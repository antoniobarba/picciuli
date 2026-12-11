import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';
import type { Transaction } from '../api/types';
import { EditorsProvider } from '../app/editors';
import { SetupWizardProvider } from '../app/SetupWizard';
import { todayDay } from '../lib/dates';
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
    { type: 'account', account_id: 1, amount: -1234 },
    { type: 'external', amount: -1234, category_id: 3 },
  ],
};
const routes = {
  'GET /api/v1/settings': { currency: '€', minor_digits: 2, currency_code: 'EUR' },
  'GET /api/v1/accounts': [account],
  'GET /api/v1/categories': [{ id: 3, name: 'Food', symbol: 'F', parent_id: null, position: 1, color: null }],
  'GET /api/v1/transactions': [coffee],
  'GET /api/v1/accounts/1/register': {
    account,
    starting_balance: 100000,
    ending_balance: 98766,
    entries: [{ transaction: coffee, amount: -1234, balance: 98766 }],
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

/** The new transaction the duplicate posts: the source's body, dated today. */
const duplicateBody = {
  date: todayDay(),
  splits: [
    { type: 'account', account_id: 1, amount: -1234 },
    { type: 'external', amount: -1234, category_id: 3 },
  ],
  description: 'Coffee beans',
  notes: 'Whole beans, 1kg',
};

async function duplicateFromMenu(row: HTMLElement, user: ReturnType<typeof userEvent.setup>) {
  await user.click(within(row).getByRole('button', { name: 'Actions' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Duplicate' }));
  expect(await screen.findByRole('dialog', { name: 'New transaction' })).toBeInTheDocument();
  expect(screen.getByLabelText('Amount')).toHaveValue('12.34');
  expect(screen.getByLabelText('Description')).toHaveValue('Coffee beans');
  expect(screen.getByLabelText('Date')).toHaveValue(todayDay());
}

describe('duplicate from the Overview day panel', () => {
  it('offers Duplicate in the row menu and posts the copy', async () => {
    const user = userEvent.setup();
    const { requests } = renderOverview();
    const row = (await screen.findByText('Coffee beans')).closest('li')!;
    await duplicateFromMenu(row, user);

    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(requests.find((r) => r.method === 'POST' && r.path === '/api/v1/transactions')).toEqual({
        method: 'POST',
        path: '/api/v1/transactions',
        body: duplicateBody,
      }),
    );
    expect(requests.some((r) => r.method === 'PATCH')).toBe(false);
  });
});

describe('duplicate from the Register rows', () => {
  it('offers Duplicate in the row menu and posts the copy', async () => {
    const user = userEvent.setup();
    const { requests } = renderRegister();
    const row = (await screen.findByText('Coffee beans')).closest('tr')!;
    await duplicateFromMenu(row, user);

    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(requests.find((r) => r.method === 'POST' && r.path === '/api/v1/transactions')).toEqual({
        method: 'POST',
        path: '/api/v1/transactions',
        body: duplicateBody,
      }),
    );
    expect(requests.some((r) => r.method === 'PATCH')).toBe(false);
  });
});