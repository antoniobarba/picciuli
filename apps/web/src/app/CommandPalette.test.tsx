import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Account, Category, Transaction } from '../api/types';
import { renderWithApi } from '../test/render';
import { CommandPalette, type Command } from './CommandPalette';

const { editTransaction, onClose } = vi.hoisted(() => ({ editTransaction: vi.fn(), onClose: vi.fn() }));
vi.mock('./editors', () => ({ useEditors: () => ({ editTransaction }) }));

const account: Account = {
  id: 1, name: 'Checking', type: 'checking', account_class: 'asset',
  opening_balance: 10000, opening_date: null, notes: null,
  position: 1, closed_on: null, is_closed: false,
};
const categories: Category[] = [{ id: 1, name: 'Groceries', parent_id: null, symbol: 'FOOD', position: 1, color: null }];
const groceries: Transaction = {
  id: 11, date: '2026-03-10', description: 'Weekly groceries', notes: null, kind: 'expense', net_amount: -4520,
  splits: [
    { type: 'account', account_id: 1, amount: -4520 },
    { type: 'external', category_id: 1, amount: -4520 },
  ],
};
const salary: Transaction = {
  id: 12, date: '2026-03-01', description: 'Salary', notes: null, kind: 'income', net_amount: 250000,
  splits: [
    { type: 'account', account_id: 1, amount: 250000 },
    { type: 'external', category_id: 1, amount: 250000 },
  ],
};
const transactions = [groceries, salary];
const routes = {
  'GET /api/v1/settings': { currency: 'EUR', minor_digits: 2, currency_code: 'EUR' },
  'GET /api/v1/accounts': [account],
  'GET /api/v1/categories': categories,
  'GET /api/v1/transactions': transactions,
};

const runOverview = vi.fn();
const runReports = vi.fn();
const runNew = vi.fn();
const commands: Command[] = [
  { id: 'new', label: 'New transaction', hint: 'n', run: runNew },
  { id: 'overview', label: 'Go to Overview', hint: '1', run: runOverview },
  { id: 'reports', label: 'Go to Reports', hint: '7', run: runReports },
];

function renderPalette(found: Transaction[] = transactions) {
  return renderWithApi(
    <MemoryRouter initialEntries={['/']}>
      <CommandPalette open onClose={onClose} commands={commands} />
      <LocationDisplay />
    </MemoryRouter>,
    { ...routes, 'GET /api/v1/transactions': found },
  );
}

/** Where the palette sent the user, to check the "search all" navigation. */
function LocationDisplay() {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

interface Recorded {
  method: string;
  path: string;
  query?: Record<string, string>;
}

/** The transaction searches the palette has sent so far. */
const searches = (requests: readonly Recorded[]) =>
  requests.filter((request) => request.method === 'GET' && request.path === '/api/v1/transactions');

beforeEach(() => {
  editTransaction.mockClear();
  onClose.mockClear();
  runNew.mockClear();
  runOverview.mockClear();
  runReports.mockClear();
});

describe('command palette', () => {
  it('filters commands as you type, without waiting for the network', async () => {
    const user = userEvent.setup();
    const { requests } = renderPalette();
    expect(screen.getAllByRole('option')).toHaveLength(3);

    await user.type(screen.getByLabelText('Search commands'), 'go to');
    // Both matching commands are on screen while the search is still debouncing.
    expect(searches(requests)).toHaveLength(0);
    expect(screen.getByRole('option', { name: /Go to Overview/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Go to Reports/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /New transaction/ })).not.toBeInTheDocument();
    expect(within(screen.getByRole('listbox')).getByText('Commands')).toBeInTheDocument();
  });

  it('runs the command under the cursor', async () => {
    const user = userEvent.setup();
    renderPalette();
    await user.type(screen.getByLabelText('Search commands'), 'go to reports');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(runReports).toHaveBeenCalled());
    expect(runOverview).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('lists matching transactions with their date, accounts, category and amount', async () => {
    const user = userEvent.setup();
    const { requests } = renderPalette();
    await user.type(screen.getByLabelText('Search commands'), 'groceries');

    const option = await screen.findByRole('option', { name: /Weekly groceries/ });
    expect(within(option).getByText('Weekly groceries')).toBeInTheDocument();
    expect(within(option).getByText('10 Mar 2026 · Checking · Groceries')).toBeInTheDocument();
    expect(within(option).getByText('-EUR 45.20')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Salary/ })).toBeInTheDocument();
    expect(screen.getByText('Transactions')).toBeInTheDocument();
    // No command matches, but the transactions take the list, so no "nothing found" row.
    expect(screen.queryByText('No matching command')).not.toBeInTheDocument();

    await waitFor(() => expect(searches(requests)).toHaveLength(1));
    expect(searches(requests)[0]?.query).toMatchObject({ text: 'groceries', newest_first: 'true', limit: '10' });
  });

  it('says so when neither a command nor a transaction matches', async () => {
    const user = userEvent.setup();
    renderPalette([]);
    await user.type(screen.getByLabelText('Search commands'), 'keyboard');
    expect(await screen.findByText('No matching command')).toBeInTheDocument();
    expect(screen.queryByText('Transactions')).not.toBeInTheDocument();
  });

  it('moves the cursor from the commands into the transactions and opens one', async () => {
    const user = userEvent.setup();
    renderPalette();
    const input = screen.getByLabelText('Search commands');
    await user.type(input, 'go to');
    await screen.findByRole('option', { name: /Weekly groceries/ });

    const options = screen.getAllByRole('option');
    // Two commands match, then both transactions, then the way to the whole list.
    expect(options).toHaveLength(5);
    expect(options[0]).toHaveTextContent('Go to Overview');
    expect(options[0]).toHaveAttribute('aria-selected', 'true');

    await user.keyboard('{ArrowDown}');
    expect(options[1]).toHaveAttribute('aria-selected', 'true');
    expect(options[2]).toHaveAttribute('aria-selected', 'false');

    // Across the group boundary and into the transactions.
    await user.keyboard('{ArrowDown}');
    const grocery = screen.getByRole('option', { name: /Weekly groceries/ });
    expect(grocery).toHaveAttribute('aria-selected', 'true');
    expect(within(grocery).getByText('Weekly groceries')).toBeInTheDocument();

    await user.keyboard('{ArrowUp}{ArrowUp}');
    expect(options[0]).toHaveAttribute('aria-selected', 'true');

    // Down past the last row, where the cursor stops on the search-all row,
    // then back up onto a transaction.
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}');
    expect(options[4]).toHaveAttribute('aria-selected', 'true');
    expect(options[4]).toHaveTextContent('Search all transactions');
    await user.keyboard('{ArrowUp}{ArrowUp}');
    expect(options[2]).toHaveAttribute('aria-selected', 'true');

    await user.keyboard('{Enter}');
    await waitFor(() => expect(editTransaction).toHaveBeenCalledWith(groceries));
    expect(runOverview).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('offers to search all transactions for the query and navigates with q', async () => {
    const user = userEvent.setup();
    renderPalette();
    await user.type(screen.getByLabelText('Search commands'), 'groceries');

    const option = await screen.findByRole('option', { name: /Search all transactions for/ });
    expect(option).toHaveTextContent('Search all transactions for “groceries”');
    await user.click(within(option).getByRole('button'));

    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('/transactions?q=groceries'),
    );
    expect(onClose).toHaveBeenCalled();
    expect(editTransaction).not.toHaveBeenCalled();
  });

  it('does not search while the query is empty', async () => {
    const user = userEvent.setup();
    const { requests } = renderPalette();
    const input = screen.getByLabelText('Search commands');
    expect(searches(requests)).toHaveLength(0);

    // Whitespace alone is not a query.
    await user.type(input, '   ');
    await waitFor(() => expect(screen.getByLabelText('Search commands')).toHaveValue('   '));
    expect(searches(requests)).toHaveLength(0);

    await user.type(input, 'go');
    await waitFor(() => expect(searches(requests)).toHaveLength(1));
    await user.clear(input);
    await waitFor(() => expect(screen.queryByRole('option', { name: /Weekly groceries/ })).not.toBeInTheDocument());
    // Clearing the field sends nothing further, and no search ever went out empty.
    expect(searches(requests)).toHaveLength(1);
    expect(searches(requests).every((request) => request.query?.text)).toBe(true);
  });
});
