/**
 * The guided first-run setup: currency, accounts, categories, the current
 * period and optional budgets, in one dialog. Every step is skippable — a
 * user may finish with an empty book — and the wizard only chains the existing
 * endpoints. Finishing (or skipping for now) records a `localStorage` flag, so
 * the Overview stops offering the wizard; the menu and palette entries always
 * remain, as a re-setup.
 */

import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { unwrap, type ApiClient } from '../api/client';
import { useApiMutation, useCategories, useMoney, useSettings } from '../api/queries';
import type { AccountType, Category, Settings as BookSettings } from '../api/types';
import { useNotify } from '../components/feedback';
import { AmountField, errorMessage, SelectField, TextField } from '../components/forms';
import { Modal } from '../components/Modal';
import { Loading } from '../components/ui';
import { currentMonthlyPeriod } from '../lib/calendar';
import { makeDay, monthTitle, parts, shortDate, todayDay } from '../lib/dates';
import { balanceFromOwed, isLiability } from '../lib/debts';
import { ACCOUNT_TYPE_LABELS } from '../lib/format';
import { endOfMonth, InputError, nonNegativeAmount, optionalAmount } from '../lib/forms';
import { CATEGORY_COLORS } from '../lib/report';
import { useStoredState } from '../lib/useStoredState';
import { NUMBER_FORMAT_OPTIONS } from '../screens/Settings';

const STEPS = ['Currency', 'Accounts', 'Categories', 'Periods', 'Budgets'] as const;
const LAST_STEP = STEPS.length - 1;

/** Starter categories offered as toggleable chips, coloured from the presets in order. */
const STARTER_CATEGORIES = ['Food', 'Home', 'Transport', 'Utilities', 'Health', 'Fun', 'Shopping', 'Salary'];

const TYPE_OPTIONS = (Object.keys(ACCOUNT_TYPE_LABELS) as AccountType[]).map((value) => ({
  value,
  label: ACCOUNT_TYPE_LABELS[value],
}));

export interface Setup {
  /** Opens the wizard; it works as a re-setup on a book that is not empty. */
  open: () => void;
  /** Setup was finished or skipped: the Overview prompt stops offering the wizard. */
  done: boolean;
  /** Records that setup is done, without creating anything. */
  markDone: () => void;
}

const SetupContext = createContext<Setup | null>(null);

export function useSetup(): Setup {
  const context = useContext(SetupContext);
  if (!context) throw new Error('useSetup outside SetupWizardProvider');
  return context;
}

/** Owns the wizard dialog and its completion flag, so Overview, the menu and the palette open the same wizard. */
export function SetupWizardProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useStoredState<boolean>('setup-wizard-done', (stored) => stored === true);
  const value = useMemo<Setup>(
    () => ({ open: () => setOpen(true), done, markDone: () => setDone(true) }),
    [done, setDone],
  );
  return (
    <SetupContext.Provider value={value}>
      {children}
      {open ? <SetupWizard open onClose={() => setOpen(false)} onDone={() => setDone(true)} /> : null}
    </SetupContext.Provider>
  );
}

interface AccountDraft {
  key: number;
  name: string;
  type: AccountType;
  /** The opening amount as typed; for a liability, what is owed. */
  opening: string;
}

interface CategoryDraft {
  name: string;
  color: string;
  selected: boolean;
}

const starterChips = (): CategoryDraft[] =>
  STARTER_CATEGORIES.map((name, index) => ({
    name,
    color: CATEGORY_COLORS[index % CATEGORY_COLORS.length]!,
    selected: true,
  }));

export function SetupWizard({
  open,
  onClose,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const notify = useNotify();
  const settings = useSettings().data;
  const categories = useCategories();
  const money = useMoney();
  const today = todayDay();

  const [step, setStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // The currency fields follow the settings until the user edits them: the
  // settings may still be loading when the wizard opens.
  const [symbolEdit, setSymbolEdit] = useState<string | null>(null);
  const [digitsEdit, setDigitsEdit] = useState<string | null>(null);
  const [codeEdit, setCodeEdit] = useState<string | null>(null);
  const [formatEdit, setFormatEdit] = useState<BookSettings['number_format'] | null>(null);
  const currency = symbolEdit ?? settings?.currency ?? '';
  const digits = digitsEdit ?? (settings ? String(settings.minor_digits) : '');
  const code = codeEdit ?? settings?.currency_code ?? '';
  const numberFormat = formatEdit ?? settings?.number_format ?? 'en';

  const rowKeys = useRef(0);
  const [accounts, setAccounts] = useState<AccountDraft[]>(() => [
    { key: 0, name: '', type: 'checking', opening: '' },
  ]);
  const updateAccount = (key: number, changes: Partial<AccountDraft>) =>
    setAccounts((current) => current.map((row) => (row.key === key ? { ...row, ...changes } : row)));
  const addAccount = () =>
    setAccounts((current) => [
      ...current,
      { key: (rowKeys.current += 1), name: '', type: 'checking', opening: '' },
    ]);
  const removeAccount = (key: number) =>
    setAccounts((current) => current.filter((row) => row.key !== key));

  const existingNames = useMemo(
    () => new Set((categories.data ?? []).map((category) => category.name.toLowerCase())),
    [categories.data],
  );
  const inBook = (name: string) => existingNames.has(name.toLowerCase());

  const [chips, setChips] = useState<CategoryDraft[]>(starterChips);
  const [custom, setCustom] = useState('');
  const chipNames = useMemo(() => new Set(chips.map((chip) => chip.name.toLowerCase())), [chips]);
  const customTaken =
    chipNames.has(custom.trim().toLowerCase()) || existingNames.has(custom.trim().toLowerCase());
  const addChip = () => {
    const name = custom.trim();
    if (!name || customTaken) return;
    setChips((current) => [
      ...current,
      { name, color: CATEGORY_COLORS[current.length % CATEGORY_COLORS.length]!, selected: true },
    ]);
    setCustom('');
  };
  const toggleChip = (name: string) =>
    setChips((current) =>
      current.map((chip) => (chip.name === name && !inBook(chip.name) ? { ...chip, selected: !chip.selected } : chip)),
    );

  /** Categories created by this wizard, for the budget step. */
  const [created, setCreated] = useState<Category[]>([]);
  const [periodId, setPeriodId] = useState<number | null>(null);
  const [budgets, setBudgets] = useState<Record<number, string>>({});
  /** Categories whose budget was created already, so a retry never hits the conflict. */
  const budgeted = useRef(new Set<number>());

  const periodPreview = useMemo(() => {
    if (!settings) return null;
    const startDay = settings.period_start_day;
    if (startDay !== null) return currentMonthlyPeriod(today, startDay, settings.period_weekend_shift);
    const { year, month } = parts(today);
    return { start: makeDay(year, month, 1), end: endOfMonth(today), name: monthTitle(year, month) };
  }, [settings, today]);

  const saveCurrency = async (api: ApiClient) => {
    if (!/^\d+$/.test(digits.trim())) throw new InputError('decimal digits must be a whole number');
    return unwrap(
      api.PATCH('/api/v1/settings', {
        body: {
          currency: currency.trim(),
          minor_digits: Number(digits.trim()),
          currency_code: code.trim() ? code.trim().toUpperCase() : null,
          number_format: numberFormat,
        },
      }),
    );
  };

  const saveAccounts = async (api: ApiClient) => {
    for (const row of accounts) {
      if (!row.name.trim()) continue;
      const typed = optionalAmount(row.opening, money) ?? 0;
      await unwrap(
        api.POST('/api/v1/accounts', {
          body: {
            name: row.name.trim(),
            type: row.type,
            // A liability is typed as what you owe; the balance is negative.
            opening_balance: isLiability(row.type) ? balanceFromOwed(typed) : typed,
            opening_date: null,
          },
        }),
      );
    }
    // Saved rows are cleared, so going back and forward does not create them twice.
    setAccounts([{ key: (rowKeys.current += 1), name: '', type: 'checking', opening: '' }]);
  };

  const saveCategories = async (api: ApiClient) => {
    const made = new Set(created.map((category) => category.name.toLowerCase()));
    const todo = chips.filter(
      (chip) => chip.selected && !inBook(chip.name) && !made.has(chip.name.toLowerCase()),
    );
    for (const chip of todo) {
      const category = await unwrap(
        api.POST('/api/v1/categories', {
          body: { name: chip.name, parent_id: null, symbol: null, color: chip.color },
        }),
      );
      setCreated((current) =>
        current.some((item) => item.id === category.id) ? current : [...current, category],
      );
    }
  };

  const savePeriod = async (api: ApiClient) => {
    if (periodId !== null || !periodPreview) return;
    const period = await unwrap(
      api.POST('/api/v1/periods', {
        body: { start: periodPreview.start, end: periodPreview.end, name: periodPreview.name },
      }),
    );
    setPeriodId(period.id);
  };

  const saveBudgets = async (api: ApiClient) => {
    if (periodId === null) return;
    // Every amount is validated before anything is created.
    const entries = created
      .map((category) => ({
        category,
        text: (budgets[category.id] ?? '').trim(),
        amount: nonNegativeAmount(budgets[category.id] ?? '', money, `budget for ${category.name}`),
      }))
      .filter((entry) => entry.text);
    for (const entry of entries) {
      if (budgeted.current.has(entry.category.id)) continue;
      await unwrap(
        api.POST('/api/v1/budgets', {
          body: { category_id: entry.category.id, period_id: periodId, amount: entry.amount },
        }),
      );
      budgeted.current.add(entry.category.id);
    }
  };

  const save = useApiMutation(async (api, target: number) => {
    if (target === 0) return saveCurrency(api);
    if (target === 1) return saveAccounts(api);
    if (target === 2) return saveCategories(api);
    if (target === 3) return savePeriod(api);
    return saveBudgets(api);
  });

  const goNext = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await save.mutateAsync(step);
      if (step === LAST_STEP) {
        onDone();
        notify('Your book is set up', { kind: 'success' });
        onClose();
      } else {
        setStep(step + 1);
      }
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  };

  const goBack = () => {
    setError(null);
    setStep(Math.max(0, step - 1));
  };

  const skip = () => {
    setError(null);
    setStep(Math.min(LAST_STEP, step + 1));
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Set up your book"
      description="A few quick steps to get your book ready — every one can be skipped."
      wide
    >
      <ol className="wizard-steps" aria-label="Setup steps">
        {STEPS.map((name, index) => (
          <li key={name} aria-current={index === step ? 'step' : undefined}>
            {name}
          </li>
        ))}
      </ol>
      <div className="form-body">
        {step === 0 ? (
          <>
            <div className="form-row">
              <TextField label="Currency symbol" value={currency} onChange={setSymbolEdit} data-autofocus />
              <TextField label="Decimal digits" value={digits} onChange={setDigitsEdit} inputMode="numeric" />
              <SelectField
                label="Number format"
                value={numberFormat}
                options={NUMBER_FORMAT_OPTIONS}
                onChange={setFormatEdit}
              />
            </div>
            <TextField
              label="Currency code"
              value={code}
              onChange={setCodeEdit}
              placeholder="ISO code, e.g. EUR"
              maxLength={3}
              hint="Converts securities quoted in other currencies."
            />
            <p className="form-help">You can change all of this later in Settings.</p>
          </>
        ) : step === 1 ? (
          <>
            <div className="wizard-rows">
              {accounts.map((row, index) => (
                <div className="wizard-row" role="group" aria-label={`Account ${index + 1}`} key={row.key}>
                  <div className="form-row">
                    <TextField
                      label="Name"
                      value={row.name}
                      onChange={(name) => updateAccount(row.key, { name })}
                      placeholder="e.g. Checking"
                      data-autofocus={index === 0 ? true : undefined}
                    />
                    <SelectField
                      label="Type"
                      value={row.type}
                      options={TYPE_OPTIONS}
                      onChange={(type) => updateAccount(row.key, { type })}
                    />
                    <AmountField
                      label={isLiability(row.type) ? 'How much do you owe?' : 'Opening balance'}
                      value={row.opening}
                      onChange={(opening) => updateAccount(row.key, { opening })}
                      hint={isLiability(row.type) ? 'At the opening date, as a positive amount.' : undefined}
                    />
                  </div>
                  <button
                    type="button"
                    className="button small wizard-row-remove"
                    aria-label={`Remove account ${index + 1}`}
                    onClick={() => removeAccount(row.key)}
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
            <button type="button" className="button" onClick={addAccount}>
              + Add another account
            </button>
            <p className="form-help">
              Leave a row empty to skip it. Interest rates and payments can be added later on the Accounts screen.
            </p>
          </>
        ) : step === 2 ? (
          <>
            <div className="category-chips" role="group" aria-label="Starter categories">
              {chips.map((chip) => {
                const existing = inBook(chip.name);
                return (
                  <button
                    key={chip.name}
                    type="button"
                    className={`chip${chip.selected && !existing ? ' active' : ''}`}
                    aria-pressed={chip.selected && !existing}
                    disabled={existing}
                    title={existing ? 'Already in your book' : undefined}
                    onClick={() => toggleChip(chip.name)}
                  >
                    {chip.color && !existing ? (
                      <span className="category-dot" style={{ background: chip.color }} aria-hidden="true" />
                    ) : null}
                    {chip.name}
                  </button>
                );
              })}
            </div>
            <div className="form-row">
              <TextField
                label="Add your own"
                value={custom}
                onChange={setCustom}
                placeholder="e.g. Pets"
                hint={customTaken ? 'That name is already in your book.' : undefined}
              />
              <button type="button" className="button" onClick={addChip} disabled={!custom.trim() || customTaken}>
                Add
              </button>
            </div>
            <p className="form-help">
              Toggle the categories you want — symbols are derived from the names. Subcategories come later.
            </p>
          </>
        ) : step === 3 ? (
          periodPreview ? (
            <>
              <p>
                {settings?.period_start_day ? (
                  <>
                    Your periods follow your payday, day {settings.period_start_day}. The current one:{' '}
                    <strong>{periodPreview.name}</strong>, {shortDate(periodPreview.start)} –{' '}
                    {shortDate(periodPreview.end)}.
                  </>
                ) : (
                  <>
                    One period covering this month: <strong>{periodPreview.name}</strong>,{' '}
                    {shortDate(periodPreview.start)} – {shortDate(periodPreview.end)}.
                  </>
                )}
              </p>
              <p className="form-help">
                {periodId !== null
                  ? 'This period is created — Next moves on.'
                  : 'Payday-based periods and more can be set up later in Settings or on the Periods screen.'}
              </p>
            </>
          ) : (
            <Loading />
          )
        ) : (
          <>
            {periodId === null ? (
              <p className="form-help">
                Budgets belong to a period: skip this step, or go back and start the period first.
              </p>
            ) : created.length === 0 ? (
              <p className="form-help">
                No categories were picked, so there is nothing to budget. Skip this step, or add budgets later on the
                Budgets screen.
              </p>
            ) : (
              <>
                {created.map((category) => (
                  <AmountField
                    key={category.id}
                    label={category.name}
                    value={budgets[category.id] ?? ''}
                    onChange={(amount) => setBudgets((current) => ({ ...current, [category.id]: amount }))}
                    inputMode="decimal"
                  />
                ))}
                <p className="form-help">Monthly amounts, or leave empty. You can change them on the Budgets screen.</p>
              </>
            )}
          </>
        )}
      </div>
      {error ? (
        <div className="form-error" role="alert">
          {error}
        </div>
      ) : null}
      <div className="form-actions">
        <div className="form-actions-secondary">
          <button type="button" className="button" onClick={goBack} disabled={step === 0 || busy}>
            Back
          </button>
        </div>
        {step < LAST_STEP ? (
          <button type="button" className="button" onClick={skip} disabled={busy}>
            Skip
          </button>
        ) : null}
        <button type="button" className="button primary" onClick={() => void goNext()} disabled={busy}>
          {busy ? 'Saving…' : step === LAST_STEP ? 'Finish' : 'Next'}
        </button>
      </div>
    </Modal>
  );
}