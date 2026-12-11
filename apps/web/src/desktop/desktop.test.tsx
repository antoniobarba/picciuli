import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { Settings as BookSettings } from '../api/types';
import { Settings } from '../screens/Settings';
import { renderWithApi } from '../test/render';
import { DesktopContext, type DesktopSession } from './context';
import { takeSessionToken } from './session';

const settings: BookSettings = {
  currency: '€',
  minor_digits: 2,
  currency_code: 'EUR',
  cost_method: 'average',
  price_provider: 'yahoo',
  rate_provider: 'yahoo',
  number_format: 'en',
  period_start_day: null,
  period_weekend_shift: true,
};

it('takes the launch token from the address and keeps it for reloads', () => {
  window.history.replaceState(null, '', '/accounts?x=1#token=abc%2Bd');
  expect(takeSessionToken()).toBe('abc+d');
  expect(window.location.pathname + window.location.search + window.location.hash).toBe('/accounts?x=1');
  expect(takeSessionToken()).toBe('abc+d');
});

it('shows the book file instead of the account, without login', async () => {
  const user = userEvent.setup();
  const session: DesktopSession = {
    book: { path: 'C:\\Users\\me\\finance.db', name: 'finance.db', native_dialogs: true },
    openBook: vi.fn(async () => undefined),
    newBook: vi.fn(async () => undefined),
    saveCopy: vi.fn(async () => undefined),
  };
  renderWithApi(
    <DesktopContext.Provider value={session}>
      <Settings />
    </DesktopContext.Provider>,
    { 'GET /api/v1/settings': settings },
  );

  expect(await screen.findByRole('heading', { name: 'Your book' })).toBeInTheDocument();
  expect(screen.getByText('C:\\Users\\me\\finance.db')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Delete/ })).not.toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'Open a book…' }));
  await user.click(screen.getByRole('button', { name: 'New book…' }));
  await user.click(screen.getByRole('button', { name: 'Save a copy…' }));
  expect(session.openBook).toHaveBeenCalledOnce();
  expect(session.newBook).toHaveBeenCalledOnce();
  expect(session.saveCopy).toHaveBeenCalledOnce();
});
