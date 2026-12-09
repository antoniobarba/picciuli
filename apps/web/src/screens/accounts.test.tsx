import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';
import type { Account } from '../api/types';
import { renderWithApi } from '../test/render';
import { Accounts } from './Accounts';

function account(id: number, name: string, type: Account['type'], extra: Partial<Account> = {}): Account {
  return {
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
    debt_terms: null,
    ...extra,
  };
}

const checking = account(1, 'Checking', 'checking');
const visa = account(2, 'Visa', 'credit_card', { account_class: 'liability' });

const routes = {
  'GET /api/v1/settings': { currency: '€', minor_digits: 2, currency_code: 'EUR' },
  'GET /api/v1/accounts': [checking, visa],
  'GET /api/v1/accounts/balances': [
    { account: checking, balance: 123456 },
    { account: visa, balance: -150000 },
  ],
  'GET /api/v1/accounts/trends': [
    { account: checking, balance: 123456, months: 3, average_flow: 10000, low_point: null },
    { account: visa, balance: -150000, months: 3, average_flow: 5000, low_point: -200000 },
  ],
  'GET /api/v1/debts': [
    {
      account: visa,
      balance: -150000,
      owed: 150000,
      minimum_payment: 4500,
      next_due: '2026-12-15',
      payoff: '2030-04-01',
      interest_to_payoff: 61000,
      charges_to_payoff: 0,
    },
  ],
};

function renderAccounts() {
  return renderWithApi(
    <MemoryRouter>
      <Routes>
        <Route index element={<Accounts />} />
        <Route path="accounts/:accountId" element={<p>Opened the register</p>} />
      </Routes>
    </MemoryRouter>,
    routes,
  );
}

describe('Accounts screen', () => {
  it('shows a mobile card per account with its balance, progress ring and payoff date', async () => {
    renderAccounts();
    // Visibility is controlled by CSS (the table hides below 760px, the cards
    // show there), which jsdom does not apply: both are rendered and asserted.
    const checkingCard = await screen.findByRole('region', { name: 'Checking' });
    expect(checkingCard).toHaveTextContent('Checking');
    expect(checkingCard).toHaveTextContent('€1,234.56');
    expect(within(checkingCard).queryByRole('progressbar')).not.toBeInTheDocument();
    expect(screen.getByRole('table')).toBeInTheDocument();

    const visaCard = screen.getByRole('region', { name: 'Visa' });
    expect(visaCard).toHaveTextContent('Credit card');
    expect(visaCard).toHaveTextContent('-€1,500.00');
    // A quarter repaid: from -€2,000.00 at the low point to -€1,500.00 now.
    expect(within(visaCard).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '25');
    expect(visaCard).toHaveTextContent('25%');
    expect(visaCard).toHaveTextContent('Apr 2030');
  });

  it('opens the register when a card is tapped', async () => {
    const user = userEvent.setup();
    renderAccounts();
    await user.click(await screen.findByRole('region', { name: 'Visa' }));
    expect(await screen.findByText('Opened the register')).toBeInTheDocument();
  });

  it('opens the register when Enter is pressed on a focused card', async () => {
    const user = userEvent.setup();
    renderAccounts();
    const card = await screen.findByRole('region', { name: 'Checking' });
    card.focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByText('Opened the register')).toBeInTheDocument();
  });
});