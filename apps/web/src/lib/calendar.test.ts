import { describe, expect, it } from 'vitest';
import type { AccountSplit, ExternalSplit, Period, Transaction } from '../api/types';
import {
  choosePeriod,
  currentMonthlyPeriod,
  cyclePeriod,
  dayFlows,
  HEAT_LEVELS,
  heatLevel,
  monthGrid,
  shiftMonth,
  visibleRange,
} from './calendar';
import { addDays, daysBetween, longDate, shortDate, weekday } from './dates';

const period = (id: number, start: string, end: string | null = null): Period => ({
  id,
  name: `P${id}`,
  start,
  end,
});

const transaction = (
  date: string,
  net: number,
  kind: Transaction['kind'],
  splits: Transaction['splits'] = [],
): Transaction => ({
  id: Math.random(),
  date,
  description: null,
  notes: null,
  splits,
  kind,
  net_amount: net,
});

/** An external split: money entering (positive) or leaving (negative) the accounts. */
const ext = (amount: number, category_id: number | null = null): ExternalSplit => ({
  type: 'external',
  amount,
  category_id,
});

/** An account split: a change of one account's balance. */
const acct = (account_id: number, amount: number): AccountSplit => ({
  type: 'account',
  account_id,
  amount,
});

describe('dates', () => {
  it('does day arithmetic across months and years', () => {
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDays('2025-01-01', -1)).toBe('2024-12-31');
    expect(daysBetween('2025-03-01', '2025-03-31')).toBe(30);
    expect(weekday('2025-02-03')).toBe(0);
    expect(shortDate('2025-02-03')).toBe('03 Feb 2025');
    expect(longDate('2025-02-03')).toBe('Monday 03 February 2025');
  });
});

describe('monthGrid', () => {
  it('shows six Monday-first weeks', () => {
    const grid = monthGrid(2025, 2);
    expect(grid).toHaveLength(6);
    expect(grid[0]![0]).toBe('2025-01-27');
    expect(grid[0]![5]).toBe('2025-02-01');
    expect(visibleRange(2025, 2)).toEqual(['2025-01-27', '2025-03-09']);
  });
});

describe('shiftMonth', () => {
  it('clamps the day', () => {
    expect(shiftMonth('2025-01-31', 1)).toBe('2025-02-28');
    expect(shiftMonth('2024-03-31', -1)).toBe('2024-02-29');
    expect(shiftMonth('2025-12-15', 1)).toBe('2026-01-15');
    expect(shiftMonth('2025-01-15', -13)).toBe('2023-12-15');
  });
});

describe('dayFlows', () => {
  it('adds up each day and spots transfer-only days', () => {
    const flows = dayFlows([
      transaction('2025-02-03', -500, 'expense'),
      transaction('2025-02-03', 2000, 'income'),
      transaction('2025-02-04', 0, 'transfer'),
    ]);
    expect(flows.get('2025-02-03')).toEqual({ net: 1500, spend: 0, count: 2, transfersOnly: false });
    expect(flows.get('2025-02-04')).toEqual({ net: 0, spend: 0, count: 1, transfersOnly: true });
  });

  it('sums the negative external splits of the day, income and transfers aside', () => {
    const flows = dayFlows([
      // Salary in, then two expenses out on the same day.
      transaction('2025-02-05', 2000, 'income', [acct(1, 2000), ext(2000, 7)]),
      transaction('2025-02-05', -50, 'expense', [acct(1, -50), ext(-50, 2)]),
      transaction('2025-02-05', -30, 'expense', [acct(1, -30), ext(-30, 3)]),
      // A transfer-only day and an income-only day spend nothing.
      transaction('2025-02-06', 0, 'transfer', [acct(1, -100), acct(2, 100)]),
      transaction('2025-02-07', 10, 'income', [acct(1, 10), ext(10, 7)]),
    ]);
    expect(flows.get('2025-02-05')?.spend).toBe(80);
    expect(flows.get('2025-02-05')?.net).toBe(1920);
    expect(flows.get('2025-02-06')).toEqual({ net: 0, spend: 0, count: 1, transfersOnly: true });
    expect(flows.get('2025-02-07')?.spend).toBe(0);
  });

  it('counts only the negative externals of a mixed transaction', () => {
    // One card purchase split into two expenses, plus a small refund.
    const flows = dayFlows([
      transaction('2025-02-08', -90, 'mixed', [acct(1, -90), ext(-60, 2), ext(-40, 3), ext(10, 4)]),
    ]);
    expect(flows.get('2025-02-08')).toEqual({ net: -90, spend: 100, count: 1, transfersOnly: false });
  });
});

describe('heatLevel', () => {
  it('shades nothing without spend or without a maximum', () => {
    expect(heatLevel(0, 100)).toBe(0);
    expect(heatLevel(50, 0)).toBe(0);
    expect(heatLevel(0, 0)).toBe(0);
  });

  it('gives the maximum-spending day the strongest level', () => {
    expect(heatLevel(4500, 4500)).toBe(HEAT_LEVELS);
    expect(heatLevel(5000, 4500)).toBe(HEAT_LEVELS);
  });

  it('splits the range (0, max] into equal steps', () => {
    // Max 100 → the steps are (0, 20], (20, 40], (40, 60], (60, 80], (80, 100].
    expect(heatLevel(1, 100)).toBe(1);
    expect(heatLevel(20, 100)).toBe(1);
    expect(heatLevel(21, 100)).toBe(2);
    expect(heatLevel(40, 100)).toBe(2);
    expect(heatLevel(60, 100)).toBe(3);
    expect(heatLevel(80, 100)).toBe(4);
    expect(heatLevel(100, 100)).toBe(5);
  });

  it('gives tied spends the same level', () => {
    expect(heatLevel(37, 100)).toBe(heatLevel(37, 100));
    // Two days tying for the month's maximum are both the strongest.
    expect(heatLevel(120, 120)).toBe(heatLevel(120, 120));
    expect(heatLevel(120, 120)).toBe(HEAT_LEVELS);
  });
});

describe('periods', () => {
  // Most recently started first, as returned by GET /periods?on=.
  const covering = [period(3, '2025-02-10'), period(2, '2025-02-05'), period(1, '2025-02-01')];

  it('keeps the current period while it covers the day', () => {
    expect(choosePeriod(covering, 2)?.id).toBe(2);
    expect(choosePeriod(covering, 9)?.id).toBe(3);
    expect(choosePeriod([], 1)).toBeNull();
  });

  it('cycles chronologically and wraps', () => {
    expect(cyclePeriod(covering, 3, 1)?.id).toBe(1);
    expect(cyclePeriod(covering, 1, 1)?.id).toBe(2);
    expect(cyclePeriod(covering, 1, -1)?.id).toBe(3);
  });
});

describe('currentMonthlyPeriod', () => {
  it('runs from the most recent payday to the day before the next one', () => {
    // 11 December is inside the period that started on 25 November.
    expect(currentMonthlyPeriod('2026-12-11', 25, false)).toEqual({
      start: '2026-11-25',
      end: '2026-12-24',
      name: 'December 2026',
    });
    // On the payday itself the new period starts, named after January, which it covers most.
    expect(currentMonthlyPeriod('2026-12-25', 25, false)).toEqual({
      start: '2026-12-25',
      end: '2027-01-24',
      name: 'January 2027',
    });
  });

  it('clamps a payday to the length of the month', () => {
    // Day 31 of February 2026 is the 28th; 5 March is inside that period.
    expect(currentMonthlyPeriod('2026-03-05', 31, false)).toEqual({
      start: '2026-02-28',
      end: '2026-03-30',
      name: 'March 2026',
    });
  });

  it('shifts a weekend payday to the Friday before', () => {
    // 1 August 2026 is a Saturday, so the period starts on Friday 31 July.
    expect(currentMonthlyPeriod('2026-08-10', 1, true)).toEqual({
      start: '2026-07-31',
      end: '2026-08-31',
      name: 'August 2026',
    });
  });
});
