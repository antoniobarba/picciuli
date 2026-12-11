import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';
import type { Transaction } from '../api/types';
import { transactionCreateBody } from '../api/undo';
import { EditorsProvider } from '../app/editors';
import { SetupWizardProvider } from '../app/SetupWizard';
import { renderWithApi } from '../test/render';
import { Overview } from './Overview';
import { Register } from './Register';

const account = {
  id: 1, name: 'Checking', type: 'checking', account_class: 'asset',
  opening_balance: 0, opening_date: null, notes: null,
  position: 1, closed_on: null, is_closed: false,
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
    { type: 'account', account_id: 1, amount: -1234, memo: 'card' },
    { type: 'external', amount: -1234, category_id: 3 },
  ],
};
const rent: Transaction = {
  id: 8,
  date: '2026-03-10',
  description: 'Rent',
  notes: null,
  kind: 'expense',
  net_amount: -80000,
  schedule_id: 1,
  splits: [
    { type: 'account', account_id: 1, amount: -80000 },
    { type: 'external', amount: -80000, category_id: 2 },
  ],
};
const routes = {
  'GET /api/v1/settings': { currency: '€', minor_digits: 2, currency_code: 'EUR' },
  'GET /api/v1/accounts': [account],
  'GET /api/v1/categories': [],
  'GET /api/v1/transactions': [coffee, rent],
  'GET /api/v1/accounts/1/register': {
    account,
    starting_balance: 100000,
    ending_balance: 18766,
    entries: [
      { transaction: rent, amount: -80000, balance: 20000 },
      { transaction: coffee, amount: -1234, balance: 18766 },
    ],
  },
  'GET /api/v1/investments/valuations': [],
  'GET /api/v1/periods': [],
  'GET /api/v1/securities': [],
};

function renderOverview() {
  return renderWithApi(
    <MemoryRouter initialEntries={['/?day=2026-03-10']}>
      <SetupWizardProvider>
        <EditorsProvider>
          <Routes>
            <Route index element={<Overview />} />
          </Routes>
        </EditorsProvider>
      </SetupWizardProvider>
    </MemoryRouter>,
    routes,
  );
}

function renderRegister() {
  return renderWithApi(
    <MemoryRouter initialEntries={['/accounts/1']}>
      <EditorsProvider>
        <Routes>
          <Route path="accounts/:accountId" element={<Register />} />
        </Routes>
      </EditorsProvider>
    </MemoryRouter>,
    routes,
  );
}

/** The re-created transaction Undo posts: the same body as the deleted one. */
const coffeeBody = {
  date: '2026-03-10',
  splits: [
    { type: 'account', account_id: 1, amount: -1234, memo: 'card' },
    { type: 'external', amount: -1234, category_id: 3 },
  ],
  description: 'Coffee beans',
  notes: 'Whole beans, 1kg',
};

describe('transactionCreateBody', () => {
  it('maps every split field and leaves out the ones the split does not have', () => {
    const trade: Transaction = {
      id: 1,
      date: '2026-03-10',
      description: 'Bought shares',
      notes: null,
      kind: 'expense',
      net_amount: 0,
      schedule_id: null,
      splits: [
        { type: 'account', account_id: 1, amount: -10000, memo: 'buy', security_id: 4, quantity: '12.5' },
        { type: 'account', account_id: 2, amount: 9990 },
        { type: 'external', amount: 10, category_id: null, memo: 'fee' },
      ],
    };
    expect(transactionCreateBody(trade)).toEqual({
      date: '2026-03-10',
      splits: [
        { type: 'account', account_id: 1, amount: -10000, memo: 'buy', security_id: 4, quantity: '12.5' },
        { type: 'account', account_id: 2, amount: 9990 },
        { type: 'external', amount: 10, memo: 'fee' },
      ],
      description: 'Bought shares',
    });
  });
});

describe('Overview transaction deletion', () => {
  it('deletes without asking and re-creates the transaction on Undo', async () => {
    const user = userEvent.setup();
    const { requests } = renderOverview();
    const row = (await screen.findByText('Coffee beans')).closest('li')!;
    await user.click(within(row).getByRole('button', { name: 'Actions' }));
    await user.click(await screen.findByRole('menuitem', { name: /Delete/ }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() =>
      expect(requests.some((r) => r.method === 'DELETE' && r.path === '/api/v1/transactions/7')).toBe(true),
    );
    expect(await screen.findByText('Deleted “Coffee beans”')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() =>
      expect(requests.some((r) => r.method === 'POST' && r.path === '/api/v1/transactions')).toBe(true),
    );
    expect(requests.find((r) => r.method === 'POST' && r.path === '/api/v1/transactions')).toEqual({
      method: 'POST',
      path: '/api/v1/transactions',
      body: coffeeBody,
    });
  });

  it('still asks for confirmation of a recurring transaction and offers no undo', async () => {
    const user = userEvent.setup();
    const { requests } = renderOverview();
    const row = (await screen.findByText('Rent')).closest('li')!;
    await user.click(within(row).getByRole('button', { name: 'Actions' }));
    await user.click(await screen.findByRole('menuitem', { name: /Delete/ }));

    const dialog = await screen.findByRole('dialog', { name: 'Delete “Rent”?' });
    expect(requests.some((r) => r.method === 'DELETE')).toBe(false);
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(requests.some((r) => r.method === 'DELETE')).toBe(false);

    await user.click(within(row).getByRole('button', { name: 'Actions' }));
    await user.click(await screen.findByRole('menuitem', { name: /Delete/ }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(requests.some((r) => r.method === 'DELETE')).toBe(true));
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Deleted/)).not.toBeInTheDocument();
  });
});

describe('Register transaction deletion', () => {
  it('deletes without asking and re-creates the transaction on Undo', async () => {
    const user = userEvent.setup();
    const { requests } = renderRegister();
    const row = (await screen.findByText('Coffee beans')).closest('tr')!;
    await user.click(within(row).getByRole('button', { name: 'Actions' }));
    await user.click(await screen.findByRole('menuitem', { name: /Delete/ }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() =>
      expect(requests.some((r) => r.method === 'DELETE' && r.path === '/api/v1/transactions/7')).toBe(true),
    );
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() =>
      expect(requests.some((r) => r.method === 'POST' && r.path === '/api/v1/transactions')).toBe(true),
    );
    expect(requests.find((r) => r.method === 'POST' && r.path === '/api/v1/transactions')).toEqual({
      method: 'POST',
      path: '/api/v1/transactions',
      body: coffeeBody,
    });
  });

  it('still asks for confirmation of a recurring transaction and offers no undo', async () => {
    const user = userEvent.setup();
    const { requests } = renderRegister();
    const row = (await screen.findByText('Rent')).closest('tr')!;
    await user.click(within(row).getByRole('button', { name: 'Actions' }));
    await user.click(await screen.findByRole('menuitem', { name: /Delete/ }));

    const dialog = await screen.findByRole('dialog', { name: 'Delete “Rent”?' });
    expect(requests.some((r) => r.method === 'DELETE')).toBe(false);
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(requests.some((r) => r.method === 'DELETE')).toBe(false);
  });
});
