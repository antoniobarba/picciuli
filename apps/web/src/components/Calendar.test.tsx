import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { AccountSplit, ExternalSplit, Transaction } from '../api/types';
import { dayFlows } from '../lib/calendar';
import { longDate, type Day } from '../lib/dates';
import { MoneyFormat } from '../lib/money';
import { Calendar } from './Calendar';

const transaction = (
  date: string,
  net: number,
  kind: Transaction['kind'],
  splits: Transaction['splits'],
): Transaction => ({
  id: Math.random(),
  date,
  description: null,
  notes: null,
  splits,
  kind,
  net_amount: net,
});

/** An external split: money entering (positive) or leaving (negative) the accounts. */
const ext = (amount: number, category_id: number | null = null): ExternalSplit => ({
  type: 'external',
  amount,
  category_id,
});

/** An account split: a change of one account's balance. */
const acct = (account_id: number, amount: number): AccountSplit => ({
  type: 'account',
  account_id,
  amount,
});

function renderCalendar(transactions: Transaction[], day: Day = '2025-02-15', scheduled?: Set<Day>) {
  render(
    <Calendar
      day={day}
      today={day}
      flows={dayFlows(transactions)}
      scheduled={scheduled}
      period={null}
      money={new MoneyFormat('€', 2)}
      onSelect={() => {}}
      onMonth={() => {}}
    />,
  );
}

/** The day button is labelled with its long date, as in the overview. */
const dayButton = (day: Day) => screen.getByRole('button', { name: new RegExp(`^${longDate(day)}`) });

describe('Calendar heatmap', () => {
  it('shades each spending day by its share of the month and leaves zero-spend days plain', () => {
    renderCalendar([
      transaction('2025-02-05', -8000, 'expense', [acct(1, -8000), ext(-8000, 2)]),
      transaction('2025-02-10', -4000, 'expense', [acct(1, -4000), ext(-4000, 2)]),
      transaction('2025-02-15', -800, 'expense', [acct(1, -800), ext(-800, 2)]),
      // Income and transfers spend nothing.
      transaction('2025-02-20', 5000, 'income', [acct(1, 5000), ext(5000, 7)]),
      transaction('2025-02-22', 0, 'transfer', [acct(1, -100), acct(2, 100)]),
    ]);

    // The heaviest day (8000) is the strongest shade; the rest scale against it.
    expect(dayButton('2025-02-05')).toHaveClass('heat-5');
    expect(dayButton('2025-02-10')).toHaveClass('heat-3');
    expect(dayButton('2025-02-15')).toHaveClass('heat-1');
    expect(dayButton('2025-02-20')).not.toHaveClass(/heat-/);
    expect(dayButton('2025-02-22')).not.toHaveClass(/heat-/);
  });

  it('scales to the largest spend of the whole grid, including outside-month cells', () => {
    renderCalendar([
      // The grid's biggest spend sits on an outside-month cell (27 Jan pads February).
      transaction('2025-01-27', -40000, 'expense', [acct(1, -40000), ext(-40000, 2)]),
      transaction('2025-02-05', -4000, 'expense', [acct(1, -4000), ext(-4000, 2)]),
    ]);

    expect(dayButton('2025-01-27')).toHaveClass('heat-5');
    // 4000 against a 40000 maximum is only the first step, not the last.
    expect(dayButton('2025-02-05')).toHaveClass('heat-1');
  });

  it('keeps the ↻ scheduled mark visible on a shaded day', () => {
    renderCalendar([transaction('2025-02-05', -8000, 'expense', [acct(1, -8000), ext(-8000, 2)])], '2025-02-15', new Set(['2025-02-05']));

    const day = dayButton('2025-02-05');
    expect(day).toHaveClass('heat-5');
    expect(within(day).getByText('↻')).toBeInTheDocument();
  });
});