import { screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CATEGORY_COLORS } from '../lib/report';
import { renderWithApi, type FakeRequest } from '../test/render';
import { SetupWizardProvider, useSetup } from './SetupWizard';

const settings = {
  currency: '€',
  minor_digits: 2,
  currency_code: 'EUR',
  number_format: 'en',
  cost_method: 'average',
  price_provider: 'yahoo',
  rate_provider: 'ecb',
  period_start_day: null,
  period_weekend_shift: false,
};

const emptyBook: Record<string, unknown> = {
  'GET /api/v1/settings': settings,
  'GET /api/v1/accounts': [],
  'GET /api/v1/categories': [],
  'GET /api/v1/periods': [],
};

const food = { id: 11, name: 'Food', symbol: 'FO', parent_id: null, position: 1, color: null };

/** The menu or palette entry: opens the wizard through the provider. */
function SetupOpener() {
  const setup = useSetup();
  return (
    <button type="button" onClick={setup.open}>
      Open setup
    </button>
  );
}

/** Renders the provider, opens the wizard and waits until the settings have filled the first step. */
async function renderWizard(user: UserEvent, overrides: Record<string, unknown> = {}) {
  const result = renderWithApi(
    <SetupWizardProvider>
      <SetupOpener />
    </SetupWizardProvider>,
    { ...emptyBook, ...overrides },
  );
  await user.click(screen.getByRole('button', { name: 'Open setup' }));
  await screen.findByRole('dialog', { name: 'Set up your book' });
  await waitFor(() => expect(screen.getByLabelText('Currency symbol')).toHaveValue('€'));
  return result;
}

const next = () => screen.getByRole('button', { name: 'Next' });
const skip = () => screen.getByRole('button', { name: 'Skip' });
const postsTo = (requests: FakeRequest[], path: string) =>
  requests.filter((request) => request.method === 'POST' && request.path === path);

describe('SetupWizard', () => {
  afterEach(() => {
    vi.useRealTimers();
    window.localStorage.clear();
  });

  it('saves the currency settings on Next', async () => {
    const user = userEvent.setup();
    const { requests } = await renderWizard(user);

    const symbol = screen.getByLabelText('Currency symbol');
    await user.clear(symbol);
    await user.type(symbol, 'CHF');
    const code = screen.getByLabelText('Currency code');
    await user.clear(code);
    await user.type(code, 'chf');
    await user.click(next());

    await waitFor(() =>
      expect(requests.some((request) => request.method === 'PATCH' && request.path === '/api/v1/settings')).toBe(true),
    );
    expect(requests.find((request) => request.method === 'PATCH')!.body).toEqual({
      currency: 'CHF',
      minor_digits: 2,
      currency_code: 'CHF',
      number_format: 'en',
    });
  });

  it('creates accounts, flipping what a liability owes into a negative balance', async () => {
    const user = userEvent.setup();
    const { requests } = await renderWizard(user);
    await user.click(next());

    const rows = () => screen.getAllByRole('group', { name: /^Account \d+$/ });
    await user.type(within(rows()[0]!).getByLabelText('Name'), 'Checking');
    await user.type(within(rows()[0]!).getByLabelText('Opening balance'), '100.50');

    await user.click(screen.getByRole('button', { name: '+ Add another account' }));
    const loan = rows()[1]!;
    await user.type(within(loan).getByLabelText('Name'), 'Loan');
    await user.selectOptions(within(loan).getByLabelText('Type'), 'loan');
    // A liability asks what you owe, as a positive amount.
    await user.type(within(loan).getByLabelText('How much do you owe?'), '500');
    await user.click(next());

    await waitFor(() => expect(postsTo(requests, '/api/v1/accounts')).toHaveLength(2));
    const bodies = postsTo(requests, '/api/v1/accounts').map((request) => request.body);
    expect(bodies[0]).toEqual({ name: 'Checking', type: 'checking', opening_balance: 10050, opening_date: null });
    expect(bodies[1]).toEqual({ name: 'Loan', type: 'loan', opening_balance: -50000, opening_date: null });
  });

  it('creates the toggled starter categories and a custom one, and leaves the rest out', async () => {
    const user = userEvent.setup();
    const { requests } = await renderWizard(user, { 'POST /api/v1/categories': food });
    await user.click(next()); // currency
    await user.click(skip()); // accounts

    const group = screen.getByRole('group', { name: 'Starter categories' });
    expect(within(group).getByRole('button', { name: 'Food' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(group).getByRole('button', { name: 'Fun' }));
    expect(within(group).getByRole('button', { name: 'Fun' })).toHaveAttribute('aria-pressed', 'false');

    await user.type(screen.getByLabelText('Add your own'), 'Pets');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await user.click(next());

    await waitFor(() => expect(postsTo(requests, '/api/v1/categories')).toHaveLength(8));
    const bodies = postsTo(requests, '/api/v1/categories').map((request) => request.body) as {
      name: string;
      parent_id: number | null;
      symbol: string | null;
      color: string;
    }[];
    expect(bodies.map((body) => body.name)).toEqual([
      'Food',
      'Home',
      'Transport',
      'Utilities',
      'Health',
      'Shopping',
      'Salary',
      'Pets',
    ]);
    expect(bodies[0]).toEqual({ name: 'Food', parent_id: null, symbol: null, color: CATEGORY_COLORS[0] });
    expect(bodies[7]).toEqual({ name: 'Pets', parent_id: null, symbol: null, color: CATEGORY_COLORS[0] });
  });

  it('creates the current monthly period from the payday setting', async () => {
    vi.setSystemTime(new Date(2026, 11, 11, 12, 0, 0));
    const user = userEvent.setup();
    const { requests } = await renderWizard(user, {
      'GET /api/v1/settings': { ...settings, period_start_day: 25 },
      'POST /api/v1/periods': { id: 21, name: 'December 2026', start: '2026-11-25', end: '2026-12-24' },
    });
    await user.click(next()); // currency
    await user.click(skip()); // accounts
    await user.click(skip()); // categories

    // The step previews the period the payday setting describes.
    expect(screen.getByText('December 2026')).toBeInTheDocument();
    expect(screen.getByText(/25 Nov 2026 – 24 Dec 2026/)).toBeInTheDocument();

    await user.click(next());
    await waitFor(() => expect(postsTo(requests, '/api/v1/periods')).toHaveLength(1));
    expect(postsTo(requests, '/api/v1/periods')[0]!.body).toEqual({
      start: '2026-11-25',
      end: '2026-12-24',
      name: 'December 2026',
    });
  });

  it('creates a plain month period when no payday is set', async () => {
    vi.setSystemTime(new Date(2026, 11, 11, 12, 0, 0));
    const user = userEvent.setup();
    const { requests } = await renderWizard(user, {
      'POST /api/v1/periods': { id: 22, name: 'December 2026', start: '2026-12-01', end: '2026-12-31' },
    });
    await user.click(next()); // currency
    await user.click(skip()); // accounts
    await user.click(skip()); // categories

    expect(screen.getByText(/One period covering this month/)).toBeInTheDocument();
    expect(screen.getByText(/01 Dec 2026 – 31 Dec 2026/)).toBeInTheDocument();

    await user.click(next());
    await waitFor(() => expect(postsTo(requests, '/api/v1/periods')).toHaveLength(1));
    expect(postsTo(requests, '/api/v1/periods')[0]!.body).toEqual({
      start: '2026-12-01',
      end: '2026-12-31',
      name: 'December 2026',
    });
  });

  it('creates budgets for the picked categories, then finishes with a toast and the flag', async () => {
    const user = userEvent.setup();
    const { requests } = await renderWizard(user, {
      'POST /api/v1/categories': food,
      'POST /api/v1/periods': { id: 21, name: 'December 2026', start: '2026-12-01', end: '2026-12-31' },
    });
    await user.click(next()); // currency
    await user.click(skip()); // accounts

    const group = screen.getByRole('group', { name: 'Starter categories' });
    for (const name of ['Home', 'Transport', 'Utilities', 'Health', 'Fun', 'Shopping', 'Salary']) {
      await user.click(within(group).getByRole('button', { name }));
    }
    await user.click(next()); // categories: Food is created
    await user.click(next()); // periods: the current period is created

    // The budgets step offers the created categories.
    await user.type(screen.getByLabelText('Food'), '450');
    await user.click(screen.getByRole('button', { name: 'Finish' }));

    await waitFor(() => expect(postsTo(requests, '/api/v1/budgets')).toHaveLength(1));
    expect(postsTo(requests, '/api/v1/budgets')[0]!.body).toEqual({
      category_id: 11,
      period_id: 21,
      amount: 45000,
    });
    expect(window.localStorage.getItem('setup-wizard-done')).toBe('true');
    expect(await screen.findByText('Your book is set up')).toBeInTheDocument();
  });

  it('finishes with nothing created when every step is skipped', async () => {
    const user = userEvent.setup();
    const { requests } = await renderWizard(user);
    for (let step = 0; step < 4; step += 1) {
      await user.click(skip());
    }
    expect(screen.getByRole('button', { name: 'Finish' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Finish' }));

    expect(window.localStorage.getItem('setup-wizard-done')).toBe('true');
    expect(requests.filter((request) => request.method !== 'GET')).toHaveLength(0);
  });
});

describe('SetupWizardProvider', () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  it('opens the wizard from the menu or palette even after setup was skipped', async () => {
    window.localStorage.setItem('setup-wizard-done', 'true');
    const user = userEvent.setup();
    renderWithApi(
      <SetupWizardProvider>
        <SetupOpener />
      </SetupWizardProvider>,
      emptyBook,
    );

    await user.click(screen.getByRole('button', { name: 'Open setup' }));
    expect(await screen.findByRole('dialog', { name: 'Set up your book' })).toBeInTheDocument();
  });

  it('markDone records the flag', async () => {
    const user = userEvent.setup();
    function Probe() {
      const setup = useSetup();
      return (
        <div>
          <span>{setup.done ? 'done' : 'pending'}</span>
          <button type="button" onClick={setup.markDone}>
            Mark done
          </button>
        </div>
      );
    }
    renderWithApi(
      <SetupWizardProvider>
        <Probe />
      </SetupWizardProvider>,
      emptyBook,
    );

    expect(screen.getByText('pending')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Mark done' }));
    expect(screen.getByText('done')).toBeInTheDocument();
    expect(window.localStorage.getItem('setup-wizard-done')).toBe('true');
  });
});