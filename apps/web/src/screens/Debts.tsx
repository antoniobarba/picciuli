import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import {
  useAccounts,
  useDebtPlan,
  useDebtPlanState,
  useDebts,
  useMoney,
  useOccurrences,
  useSaveDebtPlanState,
  useSchedules,
} from '../api/queries';
import type {
  Account,
  DebtPlan,
  DebtPlanIn,
  DebtPlanState,
  DebtPlanStateIn,
  DebtStatus,
  Rollover,
} from '../api/types';
import { useEditors } from '../app/editors';
import { useOptionalAuth } from '../auth/AuthProvider';
import { DateField } from '../components/DateField';
import { AmountField } from '../components/forms';
import { Amount, Empty, Loading, PageHeader, ProgressBar } from '../components/ui';
import { AccountForm } from '../forms/AccountForm';
import { LoanPaymentForm } from '../forms/DebtForms';
import { parseMoneyText } from '../lib/calc';
import { addDays, shortDate, todayDay, type Day } from '../lib/dates';
import {
  byPayoffOrder,
  durationLabel,
  isCard,
  isLoan,
  MAX_LUMP_SUMS,
  parseMinRate,
  payoffLabel,
  restoreLumps,
  ROLLOVER_CHOICES,
  selectionFromRate,
  type LumpDraft,
} from '../lib/debts';
import { ACCOUNT_TYPE_LABELS, byId } from '../lib/format';
import { InputError, parseDate, positiveAmount } from '../lib/forms';
import type { MoneyFormat } from '../lib/money';
import { useDebounced } from '../lib/useDebounced';
import { useHotkeys } from '../lib/useHotkeys';

/** Days ahead in which proposed card charges and payments are shown. */
const CARD_DAYS = 45;
/** Wait after the last change before planning or saving again. */
const DEBOUNCE_MS = 300;

type Dialog = { kind: 'terms'; account: Account } | { kind: 'payment'; account: Account | null } | null;

/** Valid lump sums of the drafts; incomplete rows are left out. */
function lumpSums(drafts: readonly LumpDraft[], money: MoneyFormat, today: Day): DebtPlanIn['lump_sums'] {
  const result: NonNullable<DebtPlanIn['lump_sums']> = [];
  for (const draft of drafts) {
    try {
      result.push({ date: parseDate(draft.date, today), amount: positiveAmount(draft.amount, money) });
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
    }
  }
  return result;
}

/** A planner choice remembered on this device before the state moved to the database. */
function legacyKey(name: string, owner: string): string {
  return `picciuli-debts-${name}:${owner}`;
}

function readLegacy(key: string): unknown {
  try {
    const text = window.localStorage.getItem(key);
    return text === null ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * The planner choices remembered on this device under the old keys, or `null`
 * when there are none. Relative one-off dates are fixed to the day they mean
 * now and past or malformed rows are dropped, as when they were stored.
 */
function readLegacyPlanner(
  owner: string,
  money: MoneyFormat,
  today: Day,
): { minRate: string | null; lumpSums: DebtPlanStateIn['lump_sums'] } | null {
  const rateText = readLegacy(legacyKey('min-rate', owner));
  const storedLumps = readLegacy(legacyKey('lump-sums', owner));
  if (rateText === undefined && storedLumps === undefined) return null;
  let minRate: string | null = null;
  if (typeof rateText === 'string') {
    try {
      minRate = parseMinRate(rateText);
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
    }
  }
  return { minRate, lumpSums: lumpSums(restoreLumps(storedLumps, today), money, today) };
}

function clearLegacyPlanner(owner: string): void {
  for (const name of ['min-rate', 'lump-sums']) {
    try {
      window.localStorage.removeItem(legacyKey(name, owner));
    } catch {
      // Not removable: the keys are simply ignored from now on.
    }
  }
}

export function Debts() {
  const money = useMoney();
  const today = todayDay();
  const debts = useDebts(today);
  const planState = useDebtPlanState();
  const saveState = useSaveDebtPlanState();
  const [dialog, setDialog] = useState<Dialog>(null);
  const owner = useOptionalAuth()?.user?.profile.sub ?? 'local';
  const list = useMemo(() => [...(debts.data ?? [])].sort(byPayoffOrder), [debts.data]);

  // The planner choices: seeded from the state saved in the book, edited
  // here and saved back (debounced). `included === null` while nothing is
  // saved: the checkboxes are derived from the threshold instead.
  const [minRateText, setMinRateText] = useState('');
  const [included, setIncluded] = useState<ReadonlySet<number> | null>(null);
  const [lumps, setLumps] = useState<LumpDraft[]>([]);
  const [extraText, setExtraText] = useState('');
  const [dirty, setDirty] = useState(false);
  const [applied, setApplied] = useState<DebtPlanState | null>(null);
  const imported = useRef(false);

  // One-time import of the choices remembered on this device before the
  // planner state moved to the database: derive the selection from the
  // stored threshold, save it and clear the old keys once it is saved.
  const legacy = useMemo(() => readLegacyPlanner(owner, money, today), [owner, money, today]);
  useEffect(() => {
    if (imported.current || !planState.data || !debts.data || legacy === null) return;
    if (planState.data.included_account_ids !== null) return;
    imported.current = true;
    saveState.mutate(
      {
        min_rate: legacy.minRate,
        included_account_ids: selectionFromRate(list, legacy.minRate),
        lump_sums: legacy.lumpSums,
        extra: 0,
      },
      { onSuccess: () => clearLegacyPlanner(owner) },
    );
    // The refetch after the PUT recalls what was imported and seeds below.
  }, [planState.data, debts.data, legacy, list, saveState, owner]);

  // Seed the editors from the state saved in the book once it has arrived,
  // and never over edits that have not been saved yet. While nothing is
  // saved the defaults show (threshold empty, everything in the plan); the
  // import's refetch then recalls the imported values the same way.
  const state = planState.data;
  if (state && !dirty && applied !== state) {
    setApplied(state);
    setMinRateText(state.min_rate ?? '');
    setIncluded(state.included_account_ids === null ? null : new Set(state.included_account_ids));
    setLumps(state.lump_sums.map((lump) => ({ date: lump.date, amount: money.plain(lump.amount) })));
    setExtraText(state.extra > 0 ? money.plain(state.extra) : '');
  }

  let minRate: string | null = null;
  let minRateError: string | null = null;
  try {
    minRate = parseMinRate(minRateText);
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    minRateError = error.message;
  }

  // The extra payment as typed, in minor units; a malformed value counts
  // as none, like a cleared threshold.
  let extra = 0;
  let extraError: string | null = null;
  try {
    const typed = extraText.trim() ? parseMoneyText(extraText, money) : 0;
    if (typed < 0) throw new InputError('the extra payment cannot be negative');
    extra = typed;
  } catch (error) {
    extraError = error instanceof Error ? error.message : String(error);
  }

  // Editing the threshold re-derives the checkboxes (checked = rate at or
  // above it; a cleared field checks everything); manual ticks override.
  const onThresholdChange = (text: string) => {
    setMinRateText(text);
    let threshold: string | null;
    try {
      threshold = parseMinRate(text);
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      return;
    }
    setIncluded(new Set(selectionFromRate(list, threshold)));
    setDirty(true);
  };

  const toggleIncluded = (id: number) => {
    const next = new Set(included ?? selectionFromRate(list, minRate));
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    setIncluded(next);
    setDirty(true);
  };

  const onLumpsChange = (drafts: LumpDraft[]) => {
    setLumps(drafts);
    setDirty(true);
  };

  const onExtraTextChange = (text: string) => {
    setExtraText(text);
    setDirty(true);
  };

  // The selection as it stands: saved, or derived from the threshold.
  const checkedIds = included === null ? selectionFromRate(list, minRate) : [...included];
  const checkedSet = new Set(checkedIds);
  const checked = list.filter((debt) => checkedSet.has(debt.account.id));
  const unchecked = list.filter((debt) => !checkedSet.has(debt.account.id));

  // The saved state as it would be now: relative one-off dates are fixed to
  // the day they mean, and incomplete rows are left out. Debounced as text,
  // so an unchanged body does not restart the timer.
  const stateBody: DebtPlanStateIn = {
    min_rate: minRate,
    included_account_ids: checkedIds,
    lump_sums: lumpSums(lumps, money, today),
    extra,
  };
  const settledBody = useDebounced(dirty ? JSON.stringify(stateBody) : null, DEBOUNCE_MS);
  const savedJson = useRef<string | null>(null);
  useEffect(() => {
    if (!settledBody || settledBody === savedJson.current) return;
    savedJson.current = settledBody;
    // `dirty` stays set: the saved echo must not re-seed over the editors.
    saveState.mutate(JSON.parse(settledBody) as DebtPlanStateIn);
  }, [settledBody, saveState]);

  useHotkeys({ p: () => setDialog({ kind: 'payment', account: null }) });

  return (
    <div className="page">
      <PageHeader title="Debts">
        <button type="button" className="button primary" onClick={() => setDialog({ kind: 'payment', account: null })}>
          + Loan payment
        </button>
      </PageHeader>
      {debts.isLoading ? (
        <Loading />
      ) : list.length === 0 ? (
        <Empty>
          <p>
            Add the interest rate and the payments of your cards, loans and mortgage: edit them on the Accounts
            screen and tick “Track the interest rate and the payments”. Picciuli will then forecast when each debt
            is paid off and plan how to get there faster.
          </p>
          <Link to="/accounts" className="button primary">
            Go to Accounts
          </Link>
        </Empty>
      ) : (
        <>
          <section className="card debt-overview" aria-label="Debts overview">
            <DebtTotals debts={checked} money={money} />
            <div className="debt-filter">
              <label className="inline-field">
                Leave out debts below
                <input
                  className="amount-input"
                  inputMode="decimal"
                  placeholder="0"
                  value={minRateText}
                  onChange={(e) => onThresholdChange(e.target.value)}
                  aria-label="Leave out debts below (% a year)"
                  aria-invalid={minRateError !== null}
                />
                % a year
              </label>
              {minRateError ? (
                <span className="small negative">{minRateError}</span>
              ) : unchecked.length ? (
                <span className="small muted">
                  {unchecked.length} not in the plan:{' '}
                  {unchecked.map((debt) => `${debt.account.name} (${debt.account.debt_terms?.annual_rate}%)`).join(', ')}
                </span>
              ) : (
                <span className="small muted">Cheap debts, such as a mortgage, can be left out of the plan.</span>
              )}
            </div>
          </section>
          <div className="debt-grid">
            {list.map((debt) => (
              <DebtCard
                key={debt.account.id}
                debt={debt}
                money={money}
                today={today}
                included={checkedIds.includes(debt.account.id)}
                onToggleIncluded={() => toggleIncluded(debt.account.id)}
                onEdit={() => setDialog({ kind: 'terms', account: debt.account })}
                onPay={() => setDialog({ kind: 'payment', account: debt.account })}
              />
            ))}
          </div>
          <Planner
            debts={checked}
            lumps={lumps}
            onLumpsChange={onLumpsChange}
            extraText={extraText}
            onExtraTextChange={onExtraTextChange}
            extra={extra}
            extraError={extraError}
            money={money}
            today={today}
          />
        </>
      )}
      {dialog?.kind === 'terms' ? <AccountForm account={dialog.account} onClose={() => setDialog(null)} /> : null}
      {dialog?.kind === 'payment' ? <LoanPaymentForm loan={dialog.account} onClose={() => setDialog(null)} /> : null}
    </div>
  );
}

/** What the debts add up to, at their minimum payments. */
function DebtTotals({ debts, money }: { debts: readonly DebtStatus[]; money: MoneyFormat }) {
  const owing = debts.filter((debt) => debt.owed > 0);
  const owed = owing.reduce((sum, debt) => sum + debt.owed, 0);
  const minimums = owing.reduce((sum, debt) => sum + (debt.minimum_payment ?? 0), 0);
  const interest = owing.reduce((sum, debt) => sum + (debt.interest_to_payoff ?? 0), 0);
  const never = owing.filter((debt) => debt.payoff === null).length;
  return (
    <div className="totals debt-totals">
      <span>
        {debts.length} debt{debts.length === 1 ? '' : 's'}, owing <Amount value={-owed} money={money} bold />
      </span>
      <span>
        Minimum payments <strong>{money.amount(minimums)}</strong> a month
      </span>
      <span title="At the minimum payments, with interest">
        Interest until paid off <strong>{money.amount(interest)}</strong>
        {never ? (
          <small className="negative">
            {' '}
            + {never} never paid off at the minimum
          </small>
        ) : null}
      </span>
    </div>
  );
}

function DebtCard({
  debt,
  money,
  today,
  included,
  onToggleIncluded,
  onEdit,
  onPay,
}: {
  debt: DebtStatus;
  money: MoneyFormat;
  today: Day;
  included: boolean;
  onToggleIncluded: () => void;
  onEdit: () => void;
  onPay: () => void;
}) {
  const editors = useEditors();
  const { account } = debt;
  const terms = account.debt_terms!;
  const card = isCard(account.type);
  const schedules = useSchedules().data ?? [];
  const occurrences = useOccurrences(addDays(today, -CARD_DAYS), addDays(today, CARD_DAYS)).data ?? [];
  const mine = new Map(schedules.filter((s) => s.debt?.account_id === account.id).map((s) => [s.id, s]));
  const proposed = occurrences
    .filter((o) => mine.has(o.schedule_id) && mine.get(o.schedule_id)!.debt?.kind !== 'loan_payment')
    .filter((o) => o.date >= (mine.get(o.schedule_id)!.next_date ?? o.date))
    .slice(0, 2);
  const utilization = card && terms.credit_limit ? debt.owed / terms.credit_limit : null;

  return (
    <section className={`card debt-card${included ? '' : ' outside'}`} aria-label={account.name}>
      <div className="card-header">
        <h2>
          {account.name} <small>{ACCOUNT_TYPE_LABELS[account.type]}</small>
        </h2>
        <span className="debt-owed">
          <Amount value={-debt.owed} money={money} bold />
        </span>
      </div>
      <label className="switch debt-plan-toggle">
        <input type="checkbox" checked={included} onChange={onToggleIncluded} />
        In the plan
      </label>
      <dl className="facts debt-facts">
        <dt>Interest</dt>
        <dd>{terms.annual_rate}% a year</dd>
        <dt>{card ? 'Minimum payment' : 'Monthly payment'}</dt>
        <dd>{debt.minimum_payment != null ? money.amount(debt.minimum_payment) : '—'}</dd>
        {debt.next_due ? (
          <>
            <dt>Next due</dt>
            <dd>{shortDate(debt.next_due)}</dd>
          </>
        ) : null}
        <dt>Paid off</dt>
        <dd title="At the minimum payment, with interest">
          {debt.owed === 0 ? 'Nothing owed' : payoffLabel(debt.payoff)}
          {debt.interest_to_payoff ? (
            <span className="muted small"> · {money.amount(debt.interest_to_payoff)} interest</span>
          ) : null}
          {debt.charges_to_payoff ? (
            <span className="muted small"> · {money.amount(debt.charges_to_payoff)} fixed charges</span>
          ) : null}
        </dd>
        {utilization !== null ? (
          <>
            <dt>Credit used</dt>
            <dd className="progress-cell">
              <ProgressBar fraction={utilization} over={utilization > 0.9} />
              <span className="muted small">{Math.round(utilization * 100)}%</span>
            </dd>
          </>
        ) : null}
      </dl>
      {proposed.length ? (
        <ul className="recurring-list">
          {proposed.map((occurrence) => {
            const schedule = mine.get(occurrence.schedule_id)!;
            const due = occurrence.date <= today;
            return (
              <li key={`${occurrence.schedule_id}-${occurrence.date}`} className={due ? 'due' : undefined}>
                <span className="recurring-date">{shortDate(occurrence.date)}</span>
                <span className="recurring-title">
                  {schedule.debt?.kind === 'card_interest' ? 'Interest charge' : 'Minimum payment'}
                  <small className="muted"> · {due ? 'due' : 'predicted'}</small>
                </span>
                <Amount
                  value={schedule.debt?.kind === 'card_interest' ? -(occurrence.amount ?? 0) : (occurrence.amount ?? 0)}
                  money={money}
                  muted={schedule.debt?.kind !== 'card_interest'}
                />
                <span className="recurring-actions">
                  {due && occurrence.date === schedule.next_date ? (
                    <button
                      type="button"
                      className="button small primary"
                      onClick={() => editors.confirmOccurrence(schedule, occurrence.date)}
                    >
                      Confirm
                    </button>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
      <div className="debt-actions">
        <button type="button" className="button small" onClick={onEdit}>
          Edit terms
        </button>
        {isLoan(account.type) ? (
          <button type="button" className="button small" onClick={onPay}>
            Pay
          </button>
        ) : null}
        <Link to={`/accounts/${account.id}`} className="button small">
          Register
        </Link>
      </div>
    </section>
  );
}

function Planner({
  debts,
  lumps,
  onLumpsChange,
  extraText,
  onExtraTextChange,
  extra,
  extraError,
  money,
  today,
}: {
  debts: readonly DebtStatus[];
  lumps: readonly LumpDraft[];
  onLumpsChange: (drafts: LumpDraft[]) => void;
  /** The extra payment every month, as typed, held by the screen so it is saved. */
  extraText: string;
  onExtraTextChange: (text: string) => void;
  /** The extra payment in minor units, or zero while `extraError` is set. */
  extra: number;
  extraError: string | null;
  money: MoneyFormat;
  today: Day;
}) {
  const accounts = byId(useAccounts(true).data);
  const [rollover, setRollover] = useState<Rollover>('full');
  const [percentText, setPercentText] = useState('50');
  const budget = debts.reduce((sum, d) => sum + (d.owed ? (d.minimum_payment ?? 0) : 0), 0);
  const step = 10 ** money.digits;
  const sliderMax = Math.max(budget * 2, 500 * step);

  const percent = Number(percentText.replace(',', '.'));
  const latest = JSON.stringify({
    extra,
    rollover,
    rollover_percent: rollover === 'partial' && percent >= 0 && percent <= 100 ? String(percent) : null,
    lump_sums: lumpSums(lumps, money, today),
    include_account_ids: debts.map((debt) => debt.account.id),
    today,
  } satisfies DebtPlanIn);
  const settled = useDebounced(latest, DEBOUNCE_MS);
  const body = useMemo(() => JSON.parse(settled) as DebtPlanIn, [settled]);
  const owing = debts.some((d) => d.owed > 0);
  const plan = useDebtPlan(body, owing).data;

  return (
    <section className="card planner" aria-label="Payoff planner">
      <div className="card-header">
        <h2>
          Payoff plan <small>highest interest first</small>
        </h2>
        <span className="muted small">
          Each month every debt gets its minimum payment and the rest goes to the debt with the highest rate: the
          least interest overall.
        </span>
      </div>
      <div className="planner-controls">
        <div className="field">
          <label htmlFor="extra-slider">Extra every month</label>
          <div className="extra-control">
            <input
              id="extra-slider"
              type="range"
              min={0}
              max={sliderMax}
              step={step}
              value={Math.min(extra, sliderMax)}
              onChange={(e) => onExtraTextChange(money.plain(Number(e.target.value)))}
            />
            <input
              aria-label="Extra amount"
              className="amount-input"
              inputMode="decimal"
              value={extraText}
              placeholder={money.plain(0)}
              onChange={(e) => onExtraTextChange(e.target.value)}
            />
          </div>
          <div className="hint">
            {extraError ?? (
              <>
                On top of the minimum payments ({money.amount(budget)} a month), so you pay{' '}
                {money.amount(budget + extra)} a month.
              </>
            )}
          </div>
        </div>
        <fieldset className="rollover-options">
          <legend>When a debt is paid off, its payment…</legend>
          {ROLLOVER_CHOICES.map((choice) => (
            <label key={choice.value} className={`rollover-option${rollover === choice.value ? ' active' : ''}`}>
              <input
                type="radio"
                name="rollover"
                value={choice.value}
                checked={rollover === choice.value}
                onChange={() => setRollover(choice.value)}
              />
              <span>
                <strong>{choice.label}</strong>
                <span className="small positive">+ {choice.pros}</span>
                <span className="small negative">− {choice.cons}</span>
              </span>
            </label>
          ))}
          {rollover === 'partial' ? (
            <label className="inline-field">
              Share rolled into the next debt
              <input
                className="amount-input"
                inputMode="decimal"
                value={percentText}
                onChange={(e) => setPercentText(e.target.value)}
                aria-label="Share rolled into the next debt (%)"
              />
              %
            </label>
          ) : null}
        </fieldset>
        <div className="lump-sums">
          <div className="lump-sums-header">
            <strong>One-off payments</strong>
            <button
              type="button"
              className="button small"
              disabled={lumps.length >= MAX_LUMP_SUMS}
              onClick={() => onLumpsChange([...lumps, { date: addDays(today, 30), amount: '' }])}
            >
              + Add
            </button>
          </div>
          {lumps.map((lump, index) => (
            <div className="form-row lump-sum" key={index}>
              <DateField
                label={`Payment ${index + 1} date`}
                value={lump.date}
                onChange={(date) => onLumpsChange(lumps.map((l, i) => (i === index ? { ...l, date } : l)))}
                today={today}
              />
              <AmountField
                label={`Payment ${index + 1} amount`}
                value={lump.amount}
                onChange={(amount) => onLumpsChange(lumps.map((l, i) => (i === index ? { ...l, amount } : l)))}
              />
              <button
                type="button"
                className="icon-button"
                aria-label={`Remove payment ${index + 1}`}
                onClick={() => onLumpsChange(lumps.filter((_, i) => i !== index))}
              >
                ✕
              </button>
            </div>
          ))}
          {!lumps.length ? <p className="muted small">A bonus, a tax refund… Add it to see what it changes.</p> : null}
        </div>
      </div>
      {owing && plan ? <PlanResult plan={plan} money={money} accounts={accounts} /> : null}
    </section>
  );
}

function PlanResult({
  plan,
  money,
  accounts,
}: {
  plan: DebtPlan;
  money: MoneyFormat;
  accounts: ReadonlyMap<number, Account>;
}) {
  return (
    <div className="plan-results">
      <dl className="plan-stats">
        <div>
          <dt>Debt-free</dt>
          <dd className="strong">{plan.payoff ? payoffLabel(plan.payoff) : 'Not within 100 years'}</dd>
          {plan.payoff ? <dd className="muted small">in {durationLabel(plan.months.length)}</dd> : null}
        </div>
        <div>
          <dt>Interest</dt>
          <dd className="strong">{money.amount(plan.total_interest)}</dd>
        </div>
        {plan.total_charges ? (
          <div>
            <dt>Fixed charges</dt>
            <dd className="strong">{money.amount(plan.total_charges)}</dd>
          </div>
        ) : null}
        <div>
          <dt>Total paid</dt>
          <dd className="strong">{money.amount(plan.total_paid)}</dd>
          <dd className="muted small">{money.amount(plan.monthly_budget)} a month</dd>
        </div>
      </dl>
      <div className="table-scroll hide-sm">
        <table className="table compact payoff-table" aria-label="Payoff order">
          <thead>
            <tr>
              <th className="num">#</th>
              <th>Debt</th>
              <th className="num">Rate</th>
              <th className="num">Owed now</th>
              <th className="num">Interest</th>
              <th className="num">Paid off</th>
            </tr>
          </thead>
          <tbody>
            {plan.debts.map((debt) => {
              const account = accounts.get(debt.account_id);
              return (
                <tr key={debt.account_id}>
                  <td className="num muted">{debt.order}</td>
                  <td>{account?.name ?? `#${debt.account_id}`}</td>
                  <td className="num">{account?.debt_terms ? `${account.debt_terms.annual_rate}%` : '—'}</td>
                  <td className="num">{money.amount(debt.balance)}</td>
                  <td className="num">{money.amount(debt.interest)}</td>
                  <td className="num">{payoffLabel(debt.payoff)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {/* Phones: the table above is hidden below 760px (.hide-sm) and these cards take its place. */}
      <ol className="mobile-cards payoff-cards" role="list" aria-label="Payoff order">
        {plan.debts.map((debt) => {
          const account = accounts.get(debt.account_id);
          return (
            <li className="card payoff-card" key={debt.account_id}>
              <div className="payoff-card-head">
                <span className="muted">{debt.order}</span>
                <span className="strong">{account?.name ?? `#${debt.account_id}`}</span>
                <span className="muted small">{account?.debt_terms ? `${account.debt_terms.annual_rate}%` : '—'}</span>
              </div>
              <div className="payoff-card-body">
                <span>
                  <span className="muted small">Owed now </span>
                  <strong>{money.amount(debt.balance)}</strong>
                </span>
                <span>
                  <span className="muted small">Paid off </span>
                  <strong>{payoffLabel(debt.payoff)}</strong>
                </span>
              </div>
            </li>
          );
        })}
      </ol>
      <BalanceChart plan={plan} />
    </div>
  );
}

const CHART_WIDTH = 600;
const CHART_HEIGHT = 140;

/** Total owed month by month. */
function BalanceChart({ plan }: { plan: DebtPlan }) {
  const points = useMemo(() => {
    const longest = Math.max(1, plan.months.length);
    const start = Math.max(1, plan.debts.reduce((sum, d) => sum + d.balance, 0));
    return [start, ...plan.months.map((m) => m.balance)]
      .map((balance, index) => {
        const x = (index / longest) * CHART_WIDTH;
        const y = CHART_HEIGHT - (Math.min(balance, start) / start) * CHART_HEIGHT;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [plan]);
  return (
    <figure className="debt-chart">
      <svg
        viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label="Total owed over time"
      >
        <polyline className="chart-line" points={points} />
      </svg>
      <figcaption className="muted small">Total owed over time</figcaption>
    </figure>
  );
}
