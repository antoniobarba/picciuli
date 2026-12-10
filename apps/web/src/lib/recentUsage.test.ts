import { describe, expect, it } from 'vitest';
import type { Transaction } from '../api/types';
import { deriveRecentUsage, frequentCategoriesOf, lastAccountOf } from './recentUsage';

const TODAY = '2026-11-15';

/** A simple expense (or income) of 10.00 on `date`, in `account`, under `category`. */
function entry(
  id: number,
  date: string,
  account: number,
  category: number | null,
  kind: 'expense' | 'income' = 'expense',
): Transaction {
  const amount = kind === 'expense' ? -1000 : 1000;
  return {
    id,
    date,
    description: null,
    notes: null,
    kind,
    net_amount: amount,
    splits: [
      { type: 'account', account_id: account, amount },
      { type: 'external', amount, category_id: category },
    ],
  };
}

function transfer(id: number, date: string, from: number, to: number): Transaction {
  return {
    id,
    date,
    description: null,
    notes: null,
    kind: 'transfer',
    net_amount: 0,
    splits: [
      { type: 'account', account_id: from, amount: -500 },
      { type: 'account', account_id: to, amount: 500 },
    ],
  };
}

function mixed(id: number, date: string): Transaction {
  return {
    id,
    date,
    description: null,
    notes: null,
    kind: 'mixed',
    net_amount: -100,
    splits: [
      { type: 'account', account_id: 1, amount: -500 },
      { type: 'account', account_id: 2, amount: 400 },
      { type: 'external', amount: -100, category_id: 3 },
    ],
  };
}

describe('lastAccountOf', () => {
  it('takes the account of the newest expense or income', () => {
    expect(lastAccountOf([entry(1, '2026-11-10', 2, 3), entry(2, '2026-11-14', 5, null)])).toBe(5);
  });

  it('skips newer transfers and mixed splits', () => {
    expect(lastAccountOf([entry(1, '2026-11-10', 2, 3), mixed(2, '2026-11-14'), transfer(3, '2026-11-15', 1, 2)])).toBe(
      2,
    );
  });

  it('does not depend on the order of the list', () => {
    const list = [entry(1, '2026-11-10', 2, 3), entry(2, '2026-11-14', 5, null)];
    expect(lastAccountOf(list)).toBe(lastAccountOf([...list].reverse()));
  });

  it('prefers the first of equal dates', () => {
    expect(lastAccountOf([entry(1, '2026-11-14', 2, 3), entry(2, '2026-11-14', 7, null)])).toBe(2);
  });

  it('is null without expenses or incomes', () => {
    expect(lastAccountOf([])).toBeNull();
    expect(lastAccountOf([transfer(1, '2026-11-14', 1, 2)])).toBeNull();
  });
});

describe('frequentCategoriesOf', () => {
  it('counts the categories of the window, most used first', () => {
    expect(
      frequentCategoriesOf(
        [entry(1, '2026-11-10', 1, 4), entry(2, '2026-11-01', 1, 4), entry(3, '2026-10-01', 1, 3)],
        TODAY,
      ),
    ).toEqual([
      { categoryId: 4, count: 2, lastUsed: '2026-11-10' },
      { categoryId: 3, count: 1, lastUsed: '2026-10-01' },
    ]);
  });

  it('counts income categories too', () => {
    expect(frequentCategoriesOf([entry(1, '2026-11-10', 1, 3, 'income')], TODAY)).toEqual([
      { categoryId: 3, count: 1, lastUsed: '2026-11-10' },
    ]);
  });

  it('leaves out the day before the window opens', () => {
    // TODAY minus 90 days is 2026-08-17, the first counted day.
    expect(frequentCategoriesOf([entry(1, '2026-08-17', 1, 4), entry(2, '2026-08-16', 1, 3)], TODAY)).toEqual([
      { categoryId: 4, count: 1, lastUsed: '2026-08-17' },
    ]);
  });

  it('counts only categorized external splits of expenses and incomes', () => {
    expect(
      frequentCategoriesOf([transfer(1, '2026-11-10', 1, 2), mixed(2, '2026-11-10'), entry(3, '2026-11-10', 1, null)], TODAY),
    ).toEqual([]);
  });

  it('breaks count ties by recency, then by id', () => {
    const ordered = frequentCategoriesOf(
      [
        entry(1, '2026-10-01', 1, 9),
        entry(2, '2026-11-01', 1, 5),
        entry(3, '2026-09-01', 1, 7),
        entry(4, '2026-09-01', 1, 2),
      ],
      TODAY,
    );
    expect(ordered.map((usage) => usage.categoryId)).toEqual([5, 9, 2, 7]);
  });

  it('keeps at most `limit` categories', () => {
    const many = [1, 2, 3].map((id, index) => entry(id, `2026-11-0${index + 1}`, 1, id));
    expect(frequentCategoriesOf(many, TODAY, 2).map((usage) => usage.categoryId)).toEqual([3, 2]);
  });
});

describe('deriveRecentUsage', () => {
  it('combines the last account and the frequent categories', () => {
    expect(
      deriveRecentUsage(
        [entry(1, '2026-11-14', 2, 4), entry(2, '2026-11-10', 1, 3), transfer(3, '2026-11-15', 1, 2)],
        TODAY,
      ),
    ).toEqual({
      lastAccountId: 2,
      frequentCategories: [
        { categoryId: 4, count: 1, lastUsed: '2026-11-14' },
        { categoryId: 3, count: 1, lastUsed: '2026-11-10' },
      ],
    });
  });

  it('is empty for a book without transactions', () => {
    expect(deriveRecentUsage([], TODAY)).toEqual({ lastAccountId: null, frequentCategories: [] });
  });
});
