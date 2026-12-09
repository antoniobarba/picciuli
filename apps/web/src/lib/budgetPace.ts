/**
 * Budget pace: how far the period has elapsed versus how much of the budget
 * is spent, so the progress bar can warn about spending that runs ahead.
 */

import { daysBetween, type Day } from './dates';

/**
 * The elapsed fraction of the period on `today`, clamped to 0..1. Both the
 * start and the end day count, so a period `start..end` has
 * `daysBetween(start, end) + 1` days.
 *
 * Open periods (no end day) return `null`: there is no fixed end date to
 * measure against, so no pace marker is drawn rather than inventing one.
 */
export function periodPace(start: Day, end: Day | null, today: Day): number | null {
  if (end === null) return null;
  const total = daysBetween(start, end) + 1;
  if (total <= 0) return null;
  const elapsed = daysBetween(start, today) + 1;
  return Math.min(Math.max(elapsed / total, 0), 1);
}

/** How a budget progress bar should read at a glance. */
export type BudgetTone = 'normal' | 'near' | 'over';

/**
 * The tone for a used fraction of the budget:
 * - `over`: the budget is exceeded (the bar is red);
 * - `near`: not over, but spending is more than 10 percentage points ahead
 *   of the period's pace (the bar turns amber);
 * - `normal`: anything else. Without a pace (open period) only `over` can
 *   happen.
 */
export function budgetTone(used: number, pace: number | null, over: boolean): BudgetTone {
  if (over) return 'over';
  if (pace !== null && used > pace + 0.1) return 'near';
  return 'normal';
}
