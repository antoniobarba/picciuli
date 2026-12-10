import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Transaction } from '../api/types';
import { todayDay } from '../lib/dates';
import { renderWithApi } from '../test/render';
import { EditorsProvider, useEditors } from './editors';

const account = (id: number, name: string, type: string) => ({
  id,
  name,
  type,
  account_class: 'asset',
  opening_balance: 0,
  opening_date: null,
  notes: null,
  position: id,
  closed_on: null,
  is_closed: false,
});
const routes = {
  'GET /api/v1/settings': { currency: '€', minor_digits: 2, currency_code: 'EUR' },
  'GET /api/v1/accounts': [account(1, 'Checking', 'checking'), account(2, 'Broker', 'investment')],
  'GET /api/v1/categories': [{ id: 3, name: 'Food', symbol: 'F', parent_id: null, position: 1, color: null }],
  'GET /api/v1/securities': [
    { id: 5, name: 'All-World', symbol: 'VWCE.DE', isin: null, currency: 'EUR', kind: 'etf', notes: null },
  ],
};

const coffee: Transaction = {
  id: 7,
  date: '2026-03-10',
  description: 'Coffee beans',
  notes: 'Whole beans, 1kg',
  kind: 'expense',
  net_amount: -1234,
  schedule_id: null,
  splits: [
    { type: 'account', account_id: 1, amount: -1234 },
    { type: 'external', amount: -1234, category_id: 3 },
  ],
};
const buy: Transaction = {
  id: 11,
  date: '2026-03-10',
  description: 'Buy All-World',
  notes: null,
  kind: 'expense',
  net_amount: 0,
  schedule_id: null,
  splits: [
    { type: 'account', account_id: 2, amount: 3500, security_id: 5, quantity: '1.5' },
    { type: 'account', account_id: 1, amount: -3599 },
    { type: 'external', amount: -99, category_id: 3, memo: 'Fee' },
  ],
  trade: {
    kind: 'buy',
    account_id: 2,
    security_id: 5,
    quantity: '1.5',
    amount: 3500,
    other_account_id: 1,
    fee: 99,
    fee_category_id: 3,
    tax: 0,
    tax_category_id: null,
    gain_category_id: null,
  },
};

function DuplicateButton({ transaction }: { transaction: Transaction }) {
  const editors = useEditors();
  return (
    <button type="button" onClick={() => editors.duplicateTransaction(transaction)}>
      Duplicate
    </button>
  );
}

function renderDuplicate(transaction: Transaction) {
  return renderWithApi(
    <EditorsProvider>
      <DuplicateButton transaction={transaction} />
    </EditorsProvider>,
    routes,
  );
}

describe('duplicateTransaction', () => {
  it('opens a new transaction pre-filled from the source, dated today', async () => {
    const user = userEvent.setup();
    const { requests } = renderDuplicate(coffee);
    await user.click(screen.getByRole('button', { name: 'Duplicate' }));

    const dialog = await screen.findByRole('dialog', { name: 'New transaction' });
    expect(screen.getByLabelText('Amount')).toHaveValue('12.34');
    expect(screen.getByLabelText('Description')).toHaveValue('Coffee beans');
    expect(screen.getByLabelText('Notes')).toHaveValue('Whole beans, 1kg');
    expect(screen.getByLabelText('Category')).toHaveValue('3');
    expect(screen.getByLabelText('Date')).toHaveValue(todayDay());
    // A copy is a new transaction: no Delete or Make recurring of the source.
    expect(within(dialog).queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(requests.some((r) => r.method === 'POST' && r.path === '/api/v1/transactions')).toBe(true),
    );
    expect(requests.find((r) => r.method === 'POST' && r.path === '/api/v1/transactions')).toEqual({
      method: 'POST',
      path: '/api/v1/transactions',
      body: {
        date: todayDay(),
        splits: [
          { type: 'account', account_id: 1, amount: -1234 },
          { type: 'external', amount: -1234, category_id: 3 },
        ],
        description: 'Coffee beans',
        notes: 'Whole beans, 1kg',
      },
    });
    expect(requests.some((r) => r.method === 'PATCH')).toBe(false);
  });

  it('opens the trade form as a new trade for a purchase', async () => {
    const user = userEvent.setup();
    const { requests } = renderDuplicate(buy);
    await user.click(screen.getByRole('button', { name: 'Duplicate' }));

    expect(await screen.findByRole('dialog', { name: 'Buy shares' })).toBeInTheDocument();
    expect(screen.getByLabelText('Quantity')).toHaveValue('1.5');
    expect(screen.getByLabelText('Description')).toHaveValue('Buy All-World');
    // Like `editing`, a duplicate keeps the recorded trade's date.
    expect(screen.getByLabelText('Date')).toHaveValue('2026-03-10');

    await user.click(screen.getByRole('button', { name: 'Buy' }));
    await waitFor(() =>
      expect(requests.some((r) => r.method === 'POST' && r.path === '/api/v1/investments/buy')).toBe(true),
    );
    expect(requests.some((r) => r.method === 'PUT')).toBe(false);
  });
});