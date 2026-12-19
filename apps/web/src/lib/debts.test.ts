import { describe, expect, it } from 'vitest';
import {
  balanceFromOwed,
  durationLabel,
  emptyTermsDraft,
  NEW_CATEGORY,
  owedText,
  parseMinRate,
  parsePercent,
  payoffLabel,
  restoreLumps,
  selectionFromRate,
  termsBody,
} from './debts';
import type { DebtStatus } from '../api/types';
import { NONE_ID } from './forms';
import { MoneyFormat } from './money';

const money = new MoneyFormat('€', 2);

/** A tracked debt with the given account id and annual rate, for selection tests. */
function debt(id: number, rate: number): DebtStatus {
  return {
    account: {
      id,
      name: `Debt ${id}`,
      type: 'credit_card',
      account_class: 'liability',
      opening_balance: 0,
      opening_date: null,
      notes: null,
      position: id,
      closed_on: null,
      is_closed: false,
      debt_terms: {
        annual_rate: String(rate),
        payment: 10000,
        payment_percent: null,
        payment_full_amount: null,
        due_day: 1,
        statement_day: null,
        credit_limit: null,
        payment_account_id: null,
        interest_category_id: null,
        propose_interest: false,
        propose_minimum: false,
        charges: [],
      },
    },
    balance: -100000,
    owed: 100000,
    minimum_payment: 10000,
    next_due: '2026-12-15',
    payoff: null,
    interest_to_payoff: null,
    charges_to_payoff: null,
  };
}

describe('owed amounts', () => {
  it('turns what you owe into a negative balance and back', () => {
    expect(balanceFromOwed(150000)).toBe(-150000);
    expect(balanceFromOwed(0)).toBe(0);
    expect(owedText(-150000, money)).toBe('1500.00');
    expect(owedText(0, money)).toBe('0.00');
  });
});

describe('termsBody', () => {
  const card = {
    ...emptyTermsDraft(),
    enabled: true,
    rate: '19,9',
    percent: '3%',
    payment: '25',
    dueDay: '15',
    statementDay: '1',
    newCategory: 'Visa interest',
  };

  it('builds the terms of a credit card with a new interest category', () => {
    expect(termsBody(card, 'credit_card', money)).toEqual({
      annual_rate: '19.9',
      payment: 2500,
      payment_percent: '3',
      payment_full_amount: null,
      due_day: 15,
      statement_day: 1,
      credit_limit: null,
      payment_account_id: null,
      interest_category_id: null,
      new_interest_category: 'Visa interest',
      propose_interest: true,
      propose_minimum: true,
      charges: [],
    });
  });

  it('builds the fixed charges of a loan, dropping blank rows', () => {
    const loan = {
      ...card,
      payment: '133.71',
      charges: [
        { label: ' Insurance ', amount: '7,09', categoryId: 6 },
        { label: '', amount: '', categoryId: NONE_ID },
        { label: '', amount: '1.50', categoryId: NONE_ID },
      ],
    };
    expect(termsBody(loan, 'loan', money)?.charges).toEqual([
      { amount: 709, category_id: 6, label: 'Insurance' },
      { amount: 150, category_id: null, label: null },
    ]);
    expect(termsBody(loan, 'credit_card', money)?.charges).toEqual([]);
    expect(() => termsBody({ ...loan, payment: '8' }, 'loan', money)).toThrow(/less than the monthly payment/);
    expect(() =>
      termsBody({ ...loan, charges: [{ label: 'Fee', amount: '', categoryId: NONE_ID }] }, 'loan', money),
    ).toThrow(/amount of the Fee charge/);
  });

  it('keeps a card statement amount due in full out of the percentage base', () => {
    expect(
      termsBody({ ...card, paymentFullAmount: '2' }, 'credit_card', money)?.payment_full_amount,
    ).toBe(200);
  });

  it('drops card fields from loans and returns null without terms', () => {
    const loan = termsBody({ ...card, interestCategoryId: 7 }, 'mortgage', money);
    expect(loan).toMatchObject({ statement_day: null, payment_percent: null, propose_minimum: false });
    expect(loan?.interest_category_id).toBe(7);
    expect(termsBody({ ...card, enabled: false }, 'loan', money)).toBeNull();
    expect(termsBody(card, 'checking', money)).toBeNull();
  });

  it('explains what proposals need', () => {
    expect(() => termsBody({ ...card, statementDay: '' }, 'credit_card', money)).toThrow(/statement day/);
    expect(() =>
      termsBody({ ...card, interestCategoryId: NONE_ID, proposeMinimum: false }, 'credit_card', money),
    ).toThrow(/interest category/);
    expect(() => termsBody({ ...card, dueDay: '32' }, 'credit_card', money)).toThrow(/1 to 31/);
    expect(() => termsBody({ ...card, interestCategoryId: NEW_CATEGORY, newCategory: ' ' }, 'loan', money)).toThrow(
      /name the new interest category/,
    );
  });
});

describe('planner choices', () => {
  it('reads the minimum rate', () => {
    expect(parseMinRate(' ')).toBeNull();
    expect(parseMinRate('4,5')).toBe('4.5');
    expect(() => parseMinRate('-1')).toThrow(/minimum rate/);
  });

  it('selects the debts at or above the rate threshold', () => {
    const debts = [debt(1, 19.9), debt(2, 3.5), debt(3, 4)];
    expect(selectionFromRate(debts, '4')).toEqual([1, 3]);
    expect(selectionFromRate(debts, null)).toEqual([1, 2, 3]);
  });

  it('reminds of one-off payments that are still to come and forgets past or malformed ones', () => {
    const today = '2026-11-29';
    expect(
      restoreLumps(
        [
          { date: '2026-12-02', amount: '10', extra: true },
          { date: '2026-11-28', amount: '20' },
          { date: 'soon', amount: '' },
          { date: 5, amount: '1' },
          null,
        ],
        today,
      ),
    ).toEqual([
      { date: '2026-12-02', amount: '10' },
      { date: 'soon', amount: '' },
    ]);
    expect(restoreLumps(undefined, today)).toEqual([]);
  });
});

describe('labels', () => {
  it('formats percentages, payoff months and durations', () => {
    expect(parsePercent('4,25 %', 'rate')).toBe('4.25');
    expect(() => parsePercent('2000', 'rate')).toThrow(/between 0 and 1000/);
    expect(payoffLabel('2031-03-01')).toBe('Mar 2031');
    expect(payoffLabel(null)).toBe('—');
    expect(durationLabel(51)).toBe('4 years 3 months');
    expect(durationLabel(24)).toBe('2 years');
    expect(durationLabel(1)).toBe('1 month');
  });
});
