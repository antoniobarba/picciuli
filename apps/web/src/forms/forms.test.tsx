import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Transaction } from '../api/types';
import { addDays, todayDay } from '../lib/dates';
import { renderWithApi } from '../test/render';
import { describeImport, ImportForm } from './ImportForm';
import { PeriodForm } from './PeriodForm';
import { TransactionForm } from './TransactionForm';

const settings = {
  currency: '€',
  minor_digits: 2,
  currency_code: 'EUR',
  cost_method: 'average',
  price_provider: 'yahoo',
  rate_provider: 'yahoo',
  number_format: 'en',
};
const account = (id: number, name: string) => ({
  id,
  name,
  type: 'checking',
  account_class: 'asset',
  opening_balance: 0,
  opening_date: null,
  notes: null,
  position: id,
  closed_on: null,
  is_closed: false,
});
const routes = {
  'GET /api/v1/settings': settings,
  'GET /api/v1/accounts': [account(1, 'Checking'), account(2, 'Savings')],
  'GET /api/v1/categories': [
    { id: 3, name: 'Food', symbol: 'F', parent_id: null, position: 1, color: null },
    { id: 4, name: 'Groceries', symbol: 'G', parent_id: 3, position: 1, color: null },
  ],
  'GET /api/v1/securities': [],
};

describe('PeriodForm', () => {
  it('saves even when nobody listens for the new period', async () => {
    const onClose = vi.fn();
    const { requests } = renderWithApi(<PeriodForm open onClose={onClose} />, routes);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Name'), 'Holiday');
    await user.clear(screen.getByLabelText('Start'));
    await user.type(screen.getByLabelText('Start'), '1/8/2026');
    await user.type(screen.getByLabelText('End'), '+14');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(requests.find((r) => r.method === 'POST')).toEqual({
      method: 'POST',
      path: '/api/v1/periods',
      body: { start: '2026-08-01', end: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), name: 'Holiday' },
    });
  });

  it('focuses the first field only when there is no on-screen keyboard to pop up', async () => {
    const onClose = vi.fn();
    const { unmount } = renderWithApi(<PeriodForm open onClose={onClose} />, routes);
    await waitFor(() => expect(screen.getByLabelText('Name')).toHaveFocus());
    unmount();

    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: coarse)' }));
    try {
      renderWithApi(<PeriodForm open onClose={onClose} />, routes);
      await waitFor(() => expect(screen.getByRole('dialog')).toHaveFocus());
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('TransactionForm', () => {
  it('records a balanced split and blocks an unbalanced one', async () => {
    const onClose = vi.fn();
    const { requests } = renderWithApi(
      <TransactionForm open onClose={onClose} day="2026-11-15" accountId={1} />,
      routes,
    );
    const user = userEvent.setup();
    await screen.findByRole('option', { name: 'Food › Groceries' });
    await user.type(screen.getByLabelText('Amount'), '30');
    await user.click(screen.getByRole('tab', { name: 'Split' }));
    expect(screen.getByLabelText('Line 1 amount')).toHaveValue('-30.00');

    await user.clear(screen.getByLabelText('Line 2 amount'));
    await user.type(screen.getByLabelText('Line 2 amount'), '-20');
    expect(screen.getByText(/differ by €10\.00/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/must match/);
    expect(onClose).not.toHaveBeenCalled();

    await user.selectOptions(screen.getByLabelText('Line 3 account or category'), 'c:4');
    await user.type(screen.getByLabelText('Line 3 amount'), '-10');
    await user.type(screen.getByLabelText('Line 3 memo'), 'fruit');
    expect(screen.getByText(/✓/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const posts = requests.filter((r) => r.method === 'POST');
    expect(posts.at(-1)).toEqual({
      method: 'POST',
      path: '/api/v1/transactions',
      body: {
        date: '2026-11-15',
        description: null,
        notes: null,
        splits: [
          { type: 'account', account_id: 1, amount: -3000, memo: null },
          { type: 'external', amount: -2000, category_id: null, memo: null },
          { type: 'external', amount: -1000, category_id: 4, memo: 'fruit' },
        ],
      },
    });
  });

  it('saves an expression in the amount as its computed result', async () => {
    const onClose = vi.fn();
    const { requests } = renderWithApi(
      <TransactionForm open onClose={onClose} day="2026-11-15" accountId={1} />,
      routes,
    );
    const user = userEvent.setup();
    await screen.findByRole('option', { name: 'Food › Groceries' });
    await user.type(screen.getByLabelText('Amount'), '12.50+8.30');
    expect(screen.getByText('= 20.8')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(requests.find((r) => r.method === 'POST')).toEqual({
      method: 'POST',
      path: '/api/v1/transactions',
      body: {
        date: '2026-11-15',
        description: null,
        notes: null,
        splits: [
          { type: 'account', account_id: 1, amount: -2080 },
          { type: 'external', amount: -2080, category_id: null },
        ],
      },
    });
  });

  it('evaluates an expression typed into a split line when saving', async () => {
    const onClose = vi.fn();
    const { requests } = renderWithApi(
      <TransactionForm open onClose={onClose} day="2026-11-15" accountId={1} />,
      routes,
    );
    const user = userEvent.setup();
    await screen.findByRole('option', { name: 'Food › Groceries' });
    await user.type(screen.getByLabelText('Amount'), '30');
    await user.click(screen.getByRole('tab', { name: 'Split' }));
    // The raw split-line input keeps the expression; the totals and the save
    // both evaluate it.
    await user.clear(screen.getByLabelText('Line 2 amount'));
    await user.type(screen.getByLabelText('Line 2 amount'), '-12.50-17.50');
    expect(screen.getByText(/✓/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(requests.find((r) => r.method === 'POST')).toEqual({
      method: 'POST',
      path: '/api/v1/transactions',
      body: {
        date: '2026-11-15',
        description: null,
        notes: null,
        splits: [
          { type: 'account', account_id: 1, amount: -3000, memo: null },
          { type: 'external', amount: -3000, category_id: null, memo: null },
        ],
      },
    });
  });

  // Quick entry: the recent usage the defaults derive from, newest first as
  // the API returns it. The last one is older than the 90-day window and adds
  // nothing to the chips.
  const today = todayDay();
  const spend = (id: number, daysAgo: number, account: number, category: number | null): Transaction => ({
    id,
    date: addDays(today, -daysAgo),
    description: null,
    notes: null,
    kind: 'expense',
    net_amount: -1000,
    splits: [
      { type: 'account', account_id: account, amount: -1000 },
      { type: 'external', amount: -1000, category_id: category },
    ],
  });
  const recentUsage = [spend(21, 1, 2, 4), spend(20, 5, 1, 3), spend(19, 14, 1, 4), spend(18, 200, 2, 3)];

  it('defaults a new transaction to the account used most recently', async () => {
    renderWithApi(<TransactionForm open onClose={vi.fn()} day={today} />, {
      ...routes,
      'GET /api/v1/transactions': recentUsage,
    });
    await screen.findByRole('option', { name: 'Food › Groceries' });
    await waitFor(() => expect(screen.getByLabelText('Account')).toHaveValue('2'));
  });

  it('keeps an explicitly opened account over the recent one', async () => {
    renderWithApi(<TransactionForm open onClose={vi.fn()} day={today} accountId={1} />, {
      ...routes,
      'GET /api/v1/transactions': recentUsage,
    });
    // The chips appear once the recent usage has loaded.
    await screen.findByRole('button', { name: /Groceries/ });
    expect(screen.getByLabelText('Account')).toHaveValue('1');
  });

  it('offers the frequent categories as chips and picks one on tap', async () => {
    renderWithApi(<TransactionForm open onClose={vi.fn()} day={today} />, {
      ...routes,
      'GET /api/v1/transactions': recentUsage,
    });
    const user = userEvent.setup();
    const row = await screen.findByRole('group', { name: 'Frequent categories' });
    const chips = within(row).getAllByRole('button');
    // Most used first, symbol included.
    expect(chips.map((chip) => chip.textContent)).toEqual(['GGroceries', 'FFood']);
    expect(screen.getByLabelText('Category')).toHaveValue('0');
    await user.click(chips[0]!);
    expect(screen.getByLabelText('Category')).toHaveValue('4');
    expect(screen.getByRole('button', { name: /Groceries/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('saves and adds another, keeping date, account and category', async () => {
    const onClose = vi.fn();
    const { requests } = renderWithApi(<TransactionForm open onClose={onClose} day={today} />, {
      ...routes,
      'GET /api/v1/transactions': recentUsage,
    });
    const user = userEvent.setup();
    await screen.findByRole('option', { name: 'Food › Groceries' });
    await user.type(screen.getByLabelText('Amount'), '12.50');
    await user.type(screen.getByLabelText('Description'), 'Coffee');
    await user.click(await screen.findByRole('button', { name: /Groceries/ }));
    await user.click(screen.getByRole('button', { name: 'Save & new' }));

    await waitFor(() =>
      expect(requests.find((r) => r.method === 'POST' && r.path === '/api/v1/transactions')).toEqual({
        method: 'POST',
        path: '/api/v1/transactions',
        body: {
          date: today,
          description: 'Coffee',
          notes: null,
          splits: [
            { type: 'account', account_id: 2, amount: -1250 },
            { type: 'external', amount: -1250, category_id: 4 },
          ],
        },
      }),
    );
    // The dialog stays open for the next expense, with only the amount,
    // description and notes cleared.
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Amount')).toHaveValue('');
    expect(screen.getByLabelText('Description')).toHaveValue('');
    expect(screen.getByLabelText('Date')).toHaveValue(today);
    expect(screen.getByLabelText('Account')).toHaveValue('2');
    expect(screen.getByLabelText('Category')).toHaveValue('4');
    expect(await screen.findByText('Transaction saved')).toBeInTheDocument();
  });

  it('offers no Save & new when editing a transaction', async () => {
    const existing: Transaction = {
      id: 30,
      date: addDays(today, -14),
      description: 'Old coffee',
      notes: null,
      kind: 'expense',
      net_amount: -500,
      splits: [
        { type: 'account', account_id: 1, amount: -500 },
        { type: 'external', amount: -500, category_id: 3 },
      ],
    };
    renderWithApi(<TransactionForm open onClose={vi.fn()} day={today} transaction={existing} />, {
      ...routes,
      'GET /api/v1/transactions': recentUsage,
    });
    await screen.findByRole('option', { name: 'Food › Groceries' });
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save & new' })).not.toBeInTheDocument();
  });

  it('gives the amount a decimal pad on touch screens only', async () => {
    const onClose = vi.fn();
    const view = renderWithApi(<TransactionForm open onClose={onClose} day={today} />, routes);
    await screen.findByRole('option', { name: 'Food › Groceries' });
    expect(screen.getByLabelText('Amount')).not.toHaveAttribute('inputmode');
    view.unmount();

    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: coarse)' }));
    try {
      renderWithApi(<TransactionForm open onClose={onClose} day={today} />, routes);
      await screen.findByRole('option', { name: 'Food › Groceries' });
      expect(screen.getByLabelText('Amount')).toHaveAttribute('inputmode', 'decimal');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('ImportForm', () => {
  const result = {
    replaced: true,
    accounts: 1,
    categories: 2,
    securities: 0,
    prices: 0,
    exchange_rates: 0,
    periods: 0,
    budgets: 0,
    transactions: 5,
    duplicates: 0,
    schedules: 0,
    goals: 0,
  };

  it('uploads the raw file with the chosen mode', async () => {
    const onClose = vi.fn();
    const file = new File(['SQLite format 3'], 'local.db', { type: 'application/vnd.sqlite3' });
    const { requests } = renderWithApi(<ImportForm file={file} onClose={onClose} />, {
      'POST /api/v1/me/import': result,
    });
    const user = userEvent.setup();
    expect(screen.getByRole('button', { name: 'Merge' })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Replace my data' }));
    await user.click(screen.getByRole('button', { name: 'Replace everything' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(requests.find((r) => r.method === 'POST')).toEqual({
      method: 'POST',
      path: '/api/v1/me/import',
      query: { mode: 'replace' },
      body: 'SQLite format 3',
    });
    expect(await screen.findByText('Added 5 transactions, 1 account, 2 categories.')).toBeInTheDocument();
  });

  it('describes skipped duplicates', () => {
    expect(describeImport({ ...result, accounts: 0, categories: 0, transactions: 0, duplicates: 1 })).toBe(
      'Nothing new to add. 1 transaction was already there.',
    );
  });
});
