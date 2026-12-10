import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApi } from '../api/client';
import { ApiContext } from '../api/context';
import type { Account, Category, Transaction } from '../api/types';
import { ConfirmProvider, ToastProvider } from '../components/feedback';
import { addDays, makeDay, parts, todayDay } from '../lib/dates';
import { Transactions } from './Transactions';

const { editTransaction, duplicateTransaction } = vi.hoisted(() => ({
  editTransaction: vi.fn(),
  duplicateTransaction: vi.fn(),
}));
vi.mock('../app/editors', () => ({ useEditors: () => ({ editTransaction, duplicateTransaction }) }));

const checking: Account = {
  id: 1, name: 'Checking', type: 'checking', account_class: 'asset',
  opening_balance: 0, opening_date: null, notes: null,
  position: 1, closed_on: null, is_closed: false,
};
const savings: Account = {
  id: 2, name: 'Savings', type: 'savings', account_class: 'asset',
  opening_balance: 0, opening_date: null, notes: null,
  position: 2, closed_on: null, is_closed: false,
};
const categories: Category[] = [
  { id: 1, name: 'Food', parent_id: null, symbol: 'FOOD', position: 1, color: null },
  { id: 2, name: 'Groceries', parent_id: 1, symbol: 'GROC', position: 1, color: null },
  { id: 3, name: 'Salary', parent_id: null, symbol: 'SAL', position: 2, color: null },
];

/** 52 purchases newest first, then a salary, a bonus and a January transfer. */
const purchases: Transaction[] = Array.from({ length: 52 }, (_, index) => {
  const n = 52 - index;
  return {
    id: n,
    date: '2026-03-10',
    description: `Purchase ${String(n).padStart(2, '0')}`,
    notes: n === 1 ? 'Needle in a haystack' : null,
    kind: 'expense',
    net_amount: -100,
    splits: [
      { type: 'account', account_id: 1, amount: -100 },
      { type: 'external', amount: -100, category_id: 2 },
    ],
  };
});
const salary: Transaction = {
  id: 53, date: '2026-03-01', description: 'Salary', notes: null, kind: 'income', net_amount: 250000,
  splits: [
    { type: 'account', account_id: 1, amount: 250000 },
    { type: 'external', amount: 250000, category_id: 3 },
  ],
};
const bonus: Transaction = {
  id: 54, date: '2026-02-01', description: 'Bonus', notes: null, kind: 'income', net_amount: 500000,
  splits: [
    { type: 'account', account_id: 1, amount: 500000 },
    { type: 'external', amount: 500000, category_id: 3 },
  ],
};
const transfer: Transaction = {
  id: 55, date: '2026-01-15', description: 'Move to savings', notes: null, kind: 'transfer', net_amount: 0,
  splits: [
    { type: 'account', account_id: 1, amount: -50000 },
    { type: 'account', account_id: 2, amount: 50000 },
  ],
};
const transactions = [...purchases, salary, bonus, transfer];

/** The subcategories of a category, for the include_subcategories filter. */
const CHILDREN: Record<number, number[]> = { 1: [2], 3: [] };

/**
 * A mini transaction server: applies the same filters the API does to the
 * fixture, so the tests can assert what the screen asks for *and* what comes
 * back, page by page.
 */
function applyQuery(query: Record<string, string>): Transaction[] {
  let rows = [...transactions];
  const text = query.text?.toLowerCase();
  if (text) {
    rows = rows.filter(
      (t) =>
        (t.description ?? '').toLowerCase().includes(text) ||
        (t.notes ?? '').toLowerCase().includes(text),
    );
  }
  if (query.start) rows = rows.filter((t) => t.date >= query.start!);
  if (query.end) rows = rows.filter((t) => t.date <= query.end!);
  if (query.account_id) {
    const id = Number(query.account_id);
    rows = rows.filter((t) => t.splits.some((s) => s.type === 'account' && s.account_id === id));
  }
  if (query.category_id) {
    const categoryId = Number(query.category_id);
    const ids = query.include_subcategories === 'true' ? [categoryId, ...(CHILDREN[categoryId] ?? [])] : [categoryId];
    rows = rows.filter((t) =>
      t.splits.some((s) => s.type === 'external' && s.category_id != null && ids.includes(s.category_id)),
    );
  }
  if (query.min_amount) {
    const min = Number(query.min_amount);
    rows = rows.filter((t) => t.net_amount >= min);
  }
  if (query.max_amount) {
    const max = Number(query.max_amount);
    rows = rows.filter((t) => t.net_amount <= max);
  }
  if (query.newest_first === 'false') rows.reverse();
  const offset = Number(query.offset ?? 0);
  const limit = Number(query.limit ?? rows.length);
  return rows.slice(offset, offset + limit);
}

const routes: Record<string, unknown> = {
  'GET /api/v1/settings': { currency: 'EUR', minor_digits: 2, currency_code: 'EUR' },
  'GET /api/v1/accounts': [checking, savings],
  'GET /api/v1/categories': categories,
  'GET /api/v1/transactions': applyQuery,
};

interface FakeRequest {
  method: string;
  path: string;
  /** Query parameters, present only when the URL has some. */
  query?: Record<string, string>;
  /** Parsed JSON, or the raw text of other bodies. */
  body: unknown;
}

interface Failure {
  status: number;
  body: unknown;
}

interface RenderOptions {
  /** The URL the screen opens on. */
  initial?: string;
  /** Extra routes, on top of the shared ones. */
  routes?: Record<string, unknown>;
  /** "METHOD /path" → the error it answers, for the bulk-operation tests. */
  failures?: Record<string, Failure>;
}

/**
 * Renders the screen with a real typed API client whose `fetch` answers from
 * `routes` and records every request. Unlike `renderWithApi`, non-GET routes
 * can be made to fail, which the bulk summaries need.
 */
function renderScreen(ui: ReactNode, options: RenderOptions = {}) {
  const requests: FakeRequest[] = [];
  const fetchMock = vi.fn(async (input: Request) => {
    const url = new URL(input.url);
    const text = await input.text();
    const json = (input.headers.get('Content-Type') ?? '').includes('json');
    const body = text ? (json ? JSON.parse(text) : text) : null;
    requests.push({
      method: input.method,
      path: url.pathname,
      ...(url.search ? { query: Object.fromEntries(url.searchParams) } : {}),
      body,
    });
    const key = `${input.method} ${url.pathname}`;
    const failure = options.failures?.[key];
    if (failure) return Response.json(failure.body, { status: failure.status });
    const route = { ...routes, ...options.routes }[key];
    if (route !== undefined) {
      const payload =
        typeof route === 'function'
          ? (route as (query: Record<string, string>) => unknown)(Object.fromEntries(url.searchParams))
          : route;
      return Response.json(payload, { status: 200 });
    }
    if (input.method !== 'GET') return Response.json(body ?? {}, { status: input.method === 'POST' ? 201 : 200 });
    return Response.json({ error: 'not_found', detail: `no route for ${key}` }, { status: 404 });
  });
  const api = createApi({
    baseUrl: 'http://api.test',
    getToken: async () => 'token',
    onUnauthorized: () => {},
    fetch: fetchMock as unknown as typeof fetch,
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const result = render(
    <QueryClientProvider client={client}>
      <ApiContext.Provider value={api}>
        <ToastProvider>
          <ConfirmProvider>
            <MemoryRouter initialEntries={[options.initial ?? '/transactions']}>
              {ui}
              <LocationDisplay />
            </MemoryRouter>
          </ConfirmProvider>
        </ToastProvider>
      </ApiContext.Provider>
    </QueryClientProvider>,
  );
  return { ...result, requests };
}

/** Where the screen is, to check that the filters live in the URL. */
function LocationDisplay() {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

const location = () => screen.getByTestId('location');
const listCalls = (requests: readonly FakeRequest[]) =>
  requests.filter((request) => request.method === 'GET' && request.path === '/api/v1/transactions');
const lastListQuery = (requests: readonly FakeRequest[]) => {
  const calls = listCalls(requests);
  return calls[calls.length - 1]?.query;
};

beforeEach(() => {
  editTransaction.mockClear();
  duplicateTransaction.mockClear();
});

describe('the all transactions screen', () => {
  it('lists the book newest first with dates, accounts, categories and amounts', async () => {
    renderScreen(<Transactions />);
    expect(await screen.findByRole('heading', { name: 'All transactions' })).toBeInTheDocument();
    await screen.findByText('Purchase 52');

    // One page of 50 rows, plus the header row.
    expect(screen.getAllByRole('row')).toHaveLength(51);
    const first = screen.getByText('Purchase 52').closest('tr')!;
    expect(within(first).getByText('10 Mar 2026')).toBeInTheDocument();
    // The accounts and category show twice: once on phones, once on wide screens.
    expect(within(first).getAllByText('Checking · Food › Groceries')).toHaveLength(2);
    expect(within(first).getByText('-EUR 1.00')).toBeInTheDocument();
  });

  it('debounces the search box into the URL and the request, and narrows the list', async () => {
    const user = userEvent.setup();
    const { requests } = renderScreen(<Transactions />);
    await screen.findByText('Purchase 52');

    const search = screen.getByRole('searchbox', { name: 'Search' });
    await user.type(search, 'needle');
    // The URL follows every keystroke; the request waits for the pause.
    expect(location()).toHaveTextContent('/transactions?q=needle');
    await waitFor(() => expect(lastListQuery(requests)).toMatchObject({ text: 'needle' }));
    expect(await screen.findByText('Purchase 01')).toBeInTheDocument();
    expect(screen.queryByText('Purchase 52')).not.toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(2);

    await user.clear(search);
    expect(location()).toHaveTextContent(/^\/transactions$/);
    await waitFor(() => expect(screen.getAllByRole('row')).toHaveLength(51));
  });

  it('sets the range from the date presets and clears it with All time', async () => {
    const user = userEvent.setup();
    const { requests } = renderScreen(<Transactions />);
    await screen.findByText('Purchase 52');

    const today = todayDay();
    const { year, month } = parts(today);
    await user.click(screen.getByRole('button', { name: 'This month' }));
    expect(location()).toHaveTextContent(`from=${makeDay(year, month, 1)}&to=${today}`);
    expect(screen.getByRole('button', { name: 'This month' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() =>
      expect(lastListQuery(requests)).toMatchObject({ start: makeDay(year, month, 1), end: today }),
    );

    // Last 30 days reaches back a month before today.
    await user.click(screen.getByRole('button', { name: 'Last 30 days' }));
    expect(location()).toHaveTextContent(`from=${addDays(today, -29)}&to=${today}`);

    await user.click(screen.getByRole('button', { name: 'All time' }));
    expect(location()).toHaveTextContent(/^\/transactions$/);
    await waitFor(() => expect(lastListQuery(requests)).not.toHaveProperty('start'));
    expect(screen.getByRole('button', { name: 'All time' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('filters by account and clears every filter at once', async () => {
    const user = userEvent.setup();
    const { requests } = renderScreen(<Transactions />);
    await screen.findByText('Purchase 52');

    await user.selectOptions(screen.getByLabelText('Account'), screen.getByRole('option', { name: 'Savings' }));
    expect(location()).toHaveTextContent('account=2');
    await waitFor(() => expect(lastListQuery(requests)).toMatchObject({ account_id: '2' }));
    // Only the transfer touches Savings.
    expect(await screen.findByText('Move to savings')).toBeInTheDocument();
    expect(screen.queryByText('Purchase 52')).not.toBeInTheDocument();

    const clear = screen.getByRole('button', { name: 'Clear filters' });
    expect(clear).toBeInTheDocument();
    await user.click(clear);
    expect(location()).toHaveTextContent(/^\/transactions$/);
    await waitFor(() => expect(lastListQuery(requests)).not.toHaveProperty('account_id'));
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument();
  });

  it('filters by category, and by its subcategories when asked to', async () => {
    const user = userEvent.setup();
    const { requests } = renderScreen(<Transactions />);
    await screen.findByText('Purchase 52');

    // The toggle only makes sense with a category selected.
    expect(screen.getByRole('checkbox', { name: 'With subcategories' })).toBeDisabled();
    await user.selectOptions(screen.getByLabelText('Category'), screen.getByRole('option', { name: 'Food' }));
    expect(location()).toHaveTextContent('category=1');
    await waitFor(() => expect(lastListQuery(requests)).toMatchObject({ category_id: '1' }));
    // The purchases sit in the child category, so the parent alone matches nothing.
    expect(await screen.findByText('No transactions match these filters.')).toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: 'With subcategories' }));
    expect(location()).toHaveTextContent('category=1&sub=1');
    await waitFor(() =>
      expect(lastListQuery(requests)).toMatchObject({ category_id: '1', include_subcategories: 'true' }),
    );
    await screen.findByText('Purchase 52');
  });

  it('orders the list oldest first on request', async () => {
    const user = userEvent.setup();
    const { requests } = renderScreen(<Transactions />);
    await screen.findByText('Purchase 52');
    // Newest first, the January transfer is past the first page.
    expect(screen.queryByText('Move to savings')).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Order'), screen.getByRole('option', { name: 'Oldest first' }));
    expect(location()).toHaveTextContent('order=oldest');
    await waitFor(() => expect(lastListQuery(requests)).toMatchObject({ newest_first: 'false' }));
    // Oldest first, the transfer of January leads the list.
    expect(await screen.findByText('Move to savings')).toBeInTheDocument();
    expect(screen.getAllByRole('row')[1]).toHaveTextContent('Move to savings');
  });

  it('commits the amount filters on Enter and blur, and keeps invalid text', async () => {
    const user = userEvent.setup();
    const { requests } = renderScreen(<Transactions />);
    await screen.findByText('Purchase 52');

    await user.click(screen.getByRole('button', { name: 'More filters' }));
    const min = screen.getByLabelText('Min amount');
    await user.type(min, '12.50');
    await user.keyboard('{Enter}');
    // The URL holds minor units, as the API takes them.
    expect(location()).toHaveTextContent('min=1250');
    await waitFor(() => expect(lastListQuery(requests)).toMatchObject({ min_amount: '1250' }));
    // Only the two income transactions reach 12.50. Scoped to the table, as
    // “Salary” is also a category option.
    const table = screen.getByRole('table');
    expect(await within(table).findByText('Salary')).toBeInTheDocument();
    expect(within(table).getByText('Bonus')).toBeInTheDocument();
    expect(screen.queryByText('Purchase 52')).not.toBeInTheDocument();
    expect(screen.queryByText('Move to savings')).not.toBeInTheDocument();

    // Not an amount: the text stays, the last committed filter stays.
    await user.type(min, 'x');
    await user.keyboard('{Enter}');
    expect(location()).toHaveTextContent(/^\/transactions\?min=1250$/);

    // The max commits on blur, and an inverted range matches nothing.
    await user.type(screen.getByLabelText('Max amount'), '9.99');
    await user.tab();
    expect(location()).toHaveTextContent('min=1250&max=999');
    await waitFor(() => expect(lastListQuery(requests)).toMatchObject({ max_amount: '999' }));
    expect(await screen.findByText('No transactions match these filters.')).toBeInTheDocument();
  });

  it('opens the advanced filters from the URL, filled in', async () => {
    const { requests } = renderScreen(<Transactions />, { initial: '/transactions?min=500000&max=10000' });
    // The advanced section opens on its own when the URL carries its filters.
    expect(await screen.findByLabelText('Min amount')).toHaveValue('5000.00');
    expect(screen.getByLabelText('Max amount')).toHaveValue('100.00');
    await waitFor(() =>
      expect(lastListQuery(requests)).toMatchObject({ min_amount: '500000', max_amount: '10000' }),
    );
    expect(await screen.findByText('No transactions match these filters.')).toBeInTheDocument();
  });

  it('pages with offset and limit, and clamps a shared link past the end', async () => {
    const user = userEvent.setup();
    const { requests } = renderScreen(<Transactions />);
    await screen.findByText('Purchase 52');
    expect(screen.getAllByRole('row')).toHaveLength(51);
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(location()).toHaveTextContent('page=2');
    await waitFor(() => expect(lastListQuery(requests)).toMatchObject({ offset: '50', limit: '50' }));
    // The last five of the 55: two purchases, the salary, the bonus, the transfer.
    expect(screen.getAllByRole('row')).toHaveLength(6);
    expect(screen.queryByText('Purchase 52')).not.toBeInTheDocument();
    expect(screen.getByText('Move to savings')).toBeInTheDocument();
    // A transfer shows what moved between the accounts, in place of its zero.
    const moved = screen.getByText('Move to savings').closest('tr')!;
    expect(within(moved).getAllByText('Checking → Savings · Transfer')).toHaveLength(2);
    expect(within(moved).getByText('EUR 500.00')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Previous' }));
    expect(location()).toHaveTextContent(/^\/transactions$/);
    await waitFor(() => expect(lastListQuery(requests)).toMatchObject({ offset: '0' }));
    expect(screen.getAllByRole('row')).toHaveLength(51);
  });

  it('falls back to the first page when a shared link points past the end', async () => {
    renderScreen(<Transactions />, { initial: '/transactions?page=3' });
    // Page three of the 55 is empty, so the screen returns to page one.
    expect(await screen.findByText('Purchase 52')).toBeInTheDocument();
    expect(location()).toHaveTextContent(/^\/transactions$/);
    expect(screen.getAllByRole('row')).toHaveLength(51);
  });

  it('selects rows and deletes them in bulk after confirming', async () => {
    const user = userEvent.setup();
    const { requests } = renderScreen(<Transactions />);
    await screen.findByText('Purchase 52');

    await user.click(screen.getByRole('checkbox', { name: 'Select Purchase 52' }));
    await user.click(screen.getByRole('checkbox', { name: 'Select Purchase 51' }));
    expect(screen.getByText('2 selected')).toBeInTheDocument();
    // Ticking a box never opens the row.
    expect(editTransaction).not.toHaveBeenCalled();

    // Select all takes the whole page, and again lets go of it.
    const all = screen.getByRole('checkbox', { name: 'Select all on this page' });
    await user.click(all);
    expect(screen.getByText('50 selected')).toBeInTheDocument();
    await user.click(all);
    expect(screen.queryByText('50 selected')).not.toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Select Purchase 52' }));
    await user.click(screen.getByRole('checkbox', { name: 'Select Purchase 51' }));

    await user.click(screen.getByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog', { name: /Delete 2 transactions/ });
    expect(within(dialog).getByText('Bulk deletion cannot be undone.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));

    await waitFor(() =>
      expect(
        requests.filter((request) => request.method === 'DELETE').map((request) => request.path),
      ).toEqual(['/api/v1/transactions/52', '/api/v1/transactions/51']),
    );
    expect(await screen.findByText('Deleted 2 transactions')).toBeInTheDocument();
    // The selection is gone once the bulk run is over.
    expect(screen.queryByText('2 selected')).not.toBeInTheDocument();
  });

  it('drops the selection when the filters change', async () => {
    const user = userEvent.setup();
    renderScreen(<Transactions />);
    await screen.findByText('Purchase 52');

    await user.click(screen.getByRole('checkbox', { name: 'Select Purchase 52' }));
    expect(screen.getByText('1 selected')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Order'), screen.getByRole('option', { name: 'Oldest first' }));
    expect(screen.queryByText('1 selected')).not.toBeInTheDocument();
  });

  it('summarizes a bulk delete that only half worked', async () => {
    const user = userEvent.setup();
    const { requests } = renderScreen(<Transactions />, {
      failures: {
        'DELETE /api/v1/transactions/51': { status: 409, body: { error: 'conflict', detail: 'Locked by another session' } },
      },
    });
    await screen.findByText('Purchase 52');

    await user.click(screen.getByRole('checkbox', { name: 'Select Purchase 52' }));
    await user.click(screen.getByRole('checkbox', { name: 'Select Purchase 51' }));
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog', { name: /Delete 2 transactions/ });
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(requests.filter((request) => request.method === 'DELETE')).toHaveLength(2));
    const toast = await screen.findByText('Deleted 1 of 2 transactions: Locked by another session');
    expect(toast).toBeInTheDocument();
  });

  it('recategorizes the selection, refusing to submit without a category', async () => {
    const user = userEvent.setup();
    const { requests } = renderScreen(<Transactions />);
    await screen.findByText('Purchase 52');

    await user.click(screen.getByRole('checkbox', { name: 'Select Purchase 52' }));
    await user.click(screen.getByRole('checkbox', { name: 'Select Purchase 51' }));
    await user.click(screen.getByRole('button', { name: 'Recategorize' }));
    const dialog = await screen.findByRole('dialog', { name: 'Recategorize 2 transactions' });

    await user.click(within(dialog).getByRole('button', { name: 'Recategorize' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Choose a category.');

    await user.selectOptions(
      within(dialog).getByLabelText('Category'),
      within(dialog).getByRole('option', { name: 'Food' }),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Recategorize' }));

    // Every external split moves to Food; the account splits stay as they are.
    await waitFor(() =>
      expect(requests.find((request) => request.method === 'PATCH' && request.path === '/api/v1/transactions/52')?.body).toEqual({
        date: '2026-03-10',
        splits: [
          { type: 'account', account_id: 1, amount: -100 },
          { type: 'external', amount: -100, category_id: 1 },
        ],
        description: 'Purchase 52',
      }),
    );
    expect(requests.some((request) => request.method === 'PATCH' && request.path === '/api/v1/transactions/51')).toBe(true);
    expect(await screen.findByText('Recategorized 2 transactions')).toBeInTheDocument();
    expect(screen.queryByText('2 selected')).not.toBeInTheDocument();
  });

  it('opens a transaction from its row menu or by clicking the row', async () => {
    const user = userEvent.setup();
    renderScreen(<Transactions />);
    await screen.findByText('Purchase 52');
    const row = screen.getByText('Purchase 52').closest('tr')!;

    await user.click(within(row).getByRole('button', { name: 'Actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));
    expect(editTransaction).toHaveBeenCalledWith(expect.objectContaining({ id: 52, description: 'Purchase 52' }));

    await user.click(within(row).getByRole('button', { name: 'Actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Duplicate' }));
    expect(duplicateTransaction).toHaveBeenCalledWith(expect.objectContaining({ id: 52 }));

    // Clicking anywhere else on the row opens it too.
    await user.click(within(row).getByText('10 Mar 2026'));
    expect(editTransaction).toHaveBeenCalledTimes(2);
    expect(editTransaction).toHaveBeenLastCalledWith(expect.objectContaining({ id: 52 }));
  });
});