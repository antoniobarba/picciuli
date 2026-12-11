/** Calendar logic of the overview. */

import type { Period, Transaction } from '../api/types';
import { addDays, daysInMonth, makeDay, monthTitle, parts, weekday, type Day } from './dates';

export const WEEKS = 6;

export interface DayFlow {
  /** Sum of the external splits (income minus expenses). */
  net: number;
  /**
   * Money actually spent that day: the sum of the absolute values of the
   * negative external split amounts. Income, positive external splits
   * (refunds) and transfers never contribute, so this is always >= 0.
   */
  spend: number;
  count: number;
  transfersOnly: boolean;
}

/** Six Monday-first weeks covering a month. */
export function monthGrid(year: number, month: number): Day[][] {
  const first = makeDay(year, month, 1);
  const start = addDays(first, -weekday(first));
  return Array.from({ length: WEEKS }, (_, week) =>
    Array.from({ length: 7 }, (_, day) => addDays(start, week * 7 + day)),
  );
}

export function visibleRange(year: number, month: number): [Day, Day] {
  const grid = monthGrid(year, month);
  return [grid[0]![0]!, grid[WEEKS - 1]![6]!];
}

/** Move a day by whole months, clamping it to the length of the month. */
export function shiftMonth(day: Day, months: number): Day {
  const { year, month, day: date } = parts(day);
  const index = year * 12 + month - 1 + months;
  const newYear = Math.floor(index / 12);
  const newMonth = index - newYear * 12 + 1;
  return makeDay(newYear, newMonth, Math.min(date, daysInMonth(newYear, newMonth)));
}

export function dayFlows(transactions: Iterable<Transaction>): Map<Day, DayFlow> {
  const totals = new Map<Day, DayFlow>();
  for (const transaction of transactions) {
    const current = totals.get(transaction.date) ?? { net: 0, spend: 0, count: 0, transfersOnly: true };
    let spend = current.spend;
    for (const split of transaction.splits) {
      if (split.type === 'external' && split.amount < 0) spend -= split.amount;
    }
    totals.set(transaction.date, {
      net: current.net + transaction.net_amount,
      spend,
      count: current.count + 1,
      transfersOnly: current.transfersOnly && transaction.kind === 'transfer',
    });
  }
  return totals;
}

/** Number of heat intensity levels the calendar shades spending into. */
export const HEAT_LEVELS = 5;

/**
 * Heat intensity level (1..HEAT_LEVELS) of a day's spend relative to the
 * month's maximum spend, or 0 when there is nothing to shade.
 *
 * Scheme: the range (0, max] is split into HEAT_LEVELS equal steps of the
 * maximum, and a day lands in the step its spend reaches —
 * `level = ceil(spend / max * HEAT_LEVELS)`. So the heaviest-spending day of
 * the month is always the strongest (level HEAT_LEVELS), equal spends always
 * share a level, and any day with no spend (or an empty month) is left
 * unshaded at level 0. Spending is an integer in minor units; the ratio is
 * only used to pick a shade, never to recompute money.
 */
export function heatLevel(spend: number, max: number): number {
  if (spend <= 0 || max <= 0) return 0;
  return Math.min(HEAT_LEVELS, Math.ceil((spend * HEAT_LEVELS) / max));
}

/**
 * The period to show for a day: keep the current one while it covers the day,
 * otherwise the most recently started. `covering` is ordered as returned by
 * `GET /periods?on=` (most recently started first).
 */
export function choosePeriod(covering: readonly Period[], currentId: number | null): Period | null {
  return covering.find((period) => period.id === currentId) ?? covering[0] ?? null;
}

/** Previous (`step = -1`) or next (`step = 1`) covering period, chronologically, wrapping. */
export function cyclePeriod(
  covering: readonly Period[],
  currentId: number | null,
  step: number,
): Period | null {
  if (!covering.length) return null;
  const ordered = [...covering].reverse();
  const found = ordered.findIndex((period) => period.id === currentId);
  const index = found >= 0 ? found : ordered.length - 1;
  const length = ordered.length;
  return ordered[(((index + step) % length) + length) % length] ?? null;
}

/** Whether a period covers a day. */
export function covers(period: Period, day: Day): boolean {
  return period.start <= day && (period.end === null || day <= period.end);
}

/** The payday of a month: `startDay`, clamped to the month, or the Friday before when shifted off a weekend. */
function payday(year: number, month: number, startDay: number, weekendShift: boolean): Day {
  const day = makeDay(year, month, Math.min(startDay, daysInMonth(year, month)));
  const dayOfWeek = weekday(day);
  return weekendShift && dayOfWeek >= 5 ? addDays(day, 4 - dayOfWeek) : day;
}

/** The month a range covers most, the later one on a tie: how the library names periods. */
function coveredMonth(start: Day, end: Day): { year: number; month: number } {
  const counts = new Map<string, { year: number; month: number; days: number }>();
  for (let day = start; day <= end; day = addDays(day, 1)) {
    const { year, month } = parts(day);
    const key = `${year}-${month}`;
    const entry = counts.get(key);
    if (entry) entry.days += 1;
    else counts.set(key, { year, month, days: 1 });
  }
  let best = { year: 0, month: 0, days: 0 };
  for (const entry of counts.values()) {
    if (entry.days >= best.days) best = entry;
  }
  return best;
}

/**
 * The monthly period covering `today`, as the monthly period settings define
 * it: it starts on the most recent payday on or before `today` — the payday of
 * this month once it has passed, last month's before that — and ends the day
 * before the next payday, named after the month it covers most.
 */
export function currentMonthlyPeriod(
  today: Day,
  startDay: number,
  weekendShift: boolean,
): { start: Day; end: Day; name: string } {
  const { year, month } = parts(today);
  const thisPayday = payday(year, month, startDay, weekendShift);
  const anchor = today >= thisPayday ? { year, month } : parts(shiftMonth(today, -1));
  const start = payday(anchor.year, anchor.month, startDay, weekendShift);
  const next = parts(shiftMonth(makeDay(anchor.year, anchor.month, 1), 1));
  const end = addDays(payday(next.year, next.month, startDay, weekendShift), -1);
  const covered = coveredMonth(start, end);
  return { start, end, name: monthTitle(covered.year, covered.month) };
}
