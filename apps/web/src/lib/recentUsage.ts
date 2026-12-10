/**
 * What quick entry remembers: the account of the last expense or income, and
 * the categories used most often lately, derived from the recent transactions
 * the API returns newest-first.
 */

import type { Transaction } from '../api/types';
import { addDays, type Day } from './dates';

/** How far back the category frequency looks. */
export const USAGE_WINDOW_DAYS = 90;

/** How many frequent categories the quick-entry chips offer. */
export const FREQUENT_CATEGORY_LIMIT = 6;

/** One category, how often it was used, and on which day most recently. */
export interface CategoryUsage {
  categoryId: number;
  count: number;
  lastUsed: Day;
}

export interface RecentUsage {
  /** The account of the most recent expense or income transaction, if any. */
  lastAccountId: number | null;
  /** The most-used categories of the window, most-used first. */
  frequentCategories: CategoryUsage[];
}

/** A transfer says little about where new expenses go; a mixed split spans too much. */
function isExpenseOrIncome(transaction: Transaction): boolean {
  return transaction.kind === 'expense' || transaction.kind === 'income';
}

/**
 * The account of the newest expense or income transaction: the first account
 * split of the transaction with the latest date; on equal dates, the first in
 * `transactions`. The result does not depend on the list being sorted.
 */
export function lastAccountOf(transactions: readonly Transaction[]): number | null {
  let newest: Transaction | null = null;
  for (const transaction of transactions) {
    if (!isExpenseOrIncome(transaction)) continue;
    if (newest === null || transaction.date > newest.date) newest = transaction;
  }
  const account = newest?.splits.find((split) => split.type === 'account');
  return account && account.type === 'account' ? account.account_id : null;
}

/**
 * The categories of the expense and income transactions of the last
 * `windowDays` days, most used first. Every external split that names a
 * category counts once; ties go to the category used more recently, then to
 * the lower id, so the order is stable whatever order the transactions arrive
 * in. At most `limit` categories come back.
 */
export function frequentCategoriesOf(
  transactions: readonly Transaction[],
  today: Day,
  limit = FREQUENT_CATEGORY_LIMIT,
  windowDays = USAGE_WINDOW_DAYS,
): CategoryUsage[] {
  const earliest = addDays(today, -windowDays);
  const usage = new Map<number, CategoryUsage>();
  for (const transaction of transactions) {
    if (!isExpenseOrIncome(transaction) || transaction.date < earliest) continue;
    for (const split of transaction.splits) {
      if (split.type !== 'external' || split.category_id == null) continue;
      const seen = usage.get(split.category_id);
      if (seen) {
        seen.count += 1;
        if (transaction.date > seen.lastUsed) seen.lastUsed = transaction.date;
      } else {
        usage.set(split.category_id, { categoryId: split.category_id, count: 1, lastUsed: transaction.date });
      }
    }
  }
  return [...usage.values()]
    .sort(
      (a, b) =>
        b.count - a.count ||
        (a.lastUsed === b.lastUsed ? 0 : a.lastUsed < b.lastUsed ? 1 : -1) ||
        a.categoryId - b.categoryId,
    )
    .slice(0, limit);
}

/** Both quick-entry defaults, derived from the same recent transactions. */
export function deriveRecentUsage(transactions: readonly Transaction[], today: Day): RecentUsage {
  return {
    lastAccountId: lastAccountOf(transactions),
    frequentCategories: frequentCategoriesOf(transactions, today),
  };
}
