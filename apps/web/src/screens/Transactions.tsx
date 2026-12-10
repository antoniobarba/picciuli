import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { unwrap } from '../api/client';
import { useApi } from '../api/context';
import { useAccounts, useCategories, useMoney, useTransactionPage, type TransactionQuery } from '../api/queries';
import type { Transaction } from '../api/types';
import { transactionCreateBody, useDeleteTransaction } from '../api/undo';
import { useEditors } from '../app/editors';
import { useConfirm, useNotify } from '../components/feedback';
import { Field, FormDialog, SelectField, TextField } from '../components/forms';
import { Amount, Empty, Loading, onEnter, PageHeader, RowMenu } from '../components/ui';
import { addDays, isValidDay, makeDay, parts, shortDate, todayDay, type Day } from '../lib/dates';
import {
  byId,
  categoryLabel,
  categoryTree,
  transactionAccounts,
  transactionCategory,
  transactionTitle,
  transferAmount,
} from '../lib/format';
import { InputError } from '../lib/money';
import { useDebounced } from '../lib/useDebounced';

/** How many transactions one page asks the server for. */
const PAGE_SIZE = 50;
/** How long the search box waits for typing to stop before it reaches the server. */
const SEARCH_DEBOUNCE_MS = 250;
/** How many bulk failures the summary toast lists in full. */
const LISTED_FAILURES = 3;

function dayParam(value: string | null): Day | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const { year, month, day } = parts(value);
  return isValidDay(year, month, day) ? value : null;
}

function idParam(value: string | null): number | null {
  return value && /^\d+$/.test(value) ? Number(value) : null;
}

/** An amount filter as it lives in the URL: minor units, as the API takes them. */
function amountParam(value: string | null): number | null {
  return value && /^-?\d+$/.test(value) ? Number(value) : null;
}

/** The 1-based page of the URL, at least one. */
function pageParam(value: string | null): number {
  const page = Number(value);
  return Number.isInteger(page) && page > 0 ? page : 1;
}

/** Why one bulk call failed, as text for the summary toast. */
function failureText(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

/**
 * The PATCH body that recategorizes a transaction: its own splits, with every
 * external split moved to `categoryId`. The date, the description, the notes
 * and the account splits stay as they are.
 */
function recategorizeBody(transaction: Transaction, categoryId: number) {
  const body = transactionCreateBody(transaction);
  return {
    date: body.date,
    splits: body.splits.map((split) =>
      split.type === 'external' ? { ...split, category_id: categoryId } : split,
    ),
    ...(body.description != null ? { description: body.description } : {}),
    ...(body.notes != null ? { notes: body.notes } : {}),
  };
}

/** A typed amount filter: minor units in the URL, decimal text while typing. */
function AmountFilter({
  label,
  value,
  onCommit,
}: {
  label: string;
  /** The committed filter in minor units, straight from the URL. */
  value: number | null;
  onCommit: (minor: number | null) => void;
}) {
  const money = useMoney();
  const [text, setText] = useState(() => (value === null ? '' : money.plain(value)));
  // Follow the URL when it changes from outside: the back button, cleared
  // filters. Adjusting during render keeps the draft in step without an effect.
  const [synced, setSynced] = useState(value);
  if (synced !== value) {
    setSynced(value);
    setText(value === null ? '' : money.plain(value));
  }
  const commit = () => {
    const trimmed = text.trim();
    if (!trimmed) {
      onCommit(null);
      return;
    }
    try {
      onCommit(money.parse(trimmed));
    } catch {
      // Not an amount yet: keep the typed text and the last committed filter.
    }
  };
  return (
    <TextField
      label={label}
      value={text}
      onChange={setText}
      inputMode="decimal"
      placeholder="0.00"
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit();
      }}
    />
  );
}

/**
 * Every transaction of the book on one screen, filtered and paged by the
 * server. All filters live in the URL, so a view can be shared or bookmarked.
 */
export function Transactions() {
  const money = useMoney();
  const editors = useEditors();
  const notify = useNotify();
  const confirm = useConfirm();
  const api = useApi();
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const today = todayDay();

  // Every filter lives in the URL: q, from, to, account, category, sub, min,
  // max, order and page.
  const q = params.get('q') ?? '';
  const from = dayParam(params.get('from'));
  const to = dayParam(params.get('to'));
  const accountId = idParam(params.get('account'));
  const categoryId = idParam(params.get('category'));
  const includeSub = params.get('sub') === '1';
  const minAmount = amountParam(params.get('min'));
  const maxAmount = amountParam(params.get('max'));
  const newestFirst = params.get('order') !== 'oldest';
  const page = pageParam(params.get('page')) - 1;

  const [searchText, setSearchText] = useState(q);
  // The URL wins when it changes from outside: the back button, the palette.
  // Adjusting during render keeps the box in step without an effect.
  const [urlTerm, setUrlTerm] = useState(q);
  if (q !== urlTerm) {
    setUrlTerm(q);
    setSearchText(q);
  }
  const [selected, setSelected] = useState<ReadonlySet<number>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [recategorizing, setRecategorizing] = useState(false);
  const [moreFilters, setMoreFilters] = useState(
    () => params.has('from') || params.has('to') || params.has('min') || params.has('max'),
  );

  const accounts = useAccounts(true);
  const categories = useCategories();
  const accountMap = useMemo(() => byId(accounts.data), [accounts.data]);
  const categoryMap = useMemo(() => byId(categories.data), [categories.data]);
  const tree = useMemo(() => categoryTree(categories.data ?? []), [categories.data]);

  // The search box waits for typing to stop before its text reaches the server.
  const term = useDebounced(q, SEARCH_DEBOUNCE_MS);
  const query = useMemo<TransactionQuery>(
    () => ({
      ...(term ? { text: term } : {}),
      ...(from ? { start: from } : {}),
      ...(to ? { end: to } : {}),
      ...(accountId !== null ? { account_id: accountId } : {}),
      ...(categoryId !== null
        ? { category_id: categoryId, ...(includeSub ? { include_subcategories: true } : {}) }
        : {}),
      ...(minAmount !== null ? { min_amount: minAmount } : {}),
      ...(maxAmount !== null ? { max_amount: maxAmount } : {}),
      newest_first: newestFirst,
      limit: PAGE_SIZE,
      offset: page * PAGE_SIZE,
    }),
    [term, from, to, accountId, categoryId, includeSub, minAmount, maxAmount, newestFirst, page],
  );
  const transactions = useTransactionPage(query);
  const rows = useMemo(() => transactions.data ?? [], [transactions.data]);

  // The selection only covers what is on screen: a new filter or page drops it.
  // Adjusting during render keeps it in step without an effect.
  const [selectedFor, setSelectedFor] = useState(query);
  if (selectedFor !== query) {
    setSelectedFor(query);
    setSelected((current) => (current.size ? new Set() : current));
  }

  // A shared link can point past the end of a filtered list: fall back to page one.
  useEffect(() => {
    if (transactions.data?.length === 0 && page > 0) {
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          next.delete('page');
          return next;
        },
        { replace: true },
      );
    }
  }, [transactions.data, page, setParams]);

  /** Write filters into the URL; changing a filter also goes back to page one. */
  const update = (changes: Readonly<Record<string, string | null>>, resetPage = true) => {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const [key, value] of Object.entries(changes)) {
          if (value === null || value === '') next.delete(key);
          else next.set(key, value);
        }
        if (resetPage) next.delete('page');
        return next;
      },
      { replace: true },
    );
  };

  const goToPage = (next: number) => update({ page: next <= 1 ? null : String(next) }, false);

  const presets = useMemo(() => {
    const { year, month } = parts(today);
    return [
      { label: 'This month', from: makeDay(year, month, 1), to: today },
      { label: 'Last 30 days', from: addDays(today, -29), to: today },
      { label: 'This year', from: makeDay(year, 1, 1), to: today },
    ];
  }, [today]);
  const activePreset = presets.find((preset) => preset.from === from && preset.to === to);

  const filtersActive =
    q !== '' ||
    from !== null ||
    to !== null ||
    accountId !== null ||
    categoryId !== null ||
    minAmount !== null ||
    maxAmount !== null ||
    !newestFirst;

  const chosen = useMemo(() => rows.filter((transaction) => selected.has(transaction.id)), [rows, selected]);
  const allSelected = rows.length > 0 && chosen.length === rows.length;

  const toggleRow = (id: number) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const togglePage = () =>
    setSelected((current) => {
      const next = new Set(current);
      const select = !rows.every((transaction) => current.has(transaction.id));
      for (const transaction of rows) {
        if (select) next.add(transaction.id);
        else next.delete(transaction.id);
      }
      return next;
    });

  const removeTransaction = useDeleteTransaction();

  const removeOne = (id: number) =>
    unwrap(api.DELETE('/api/v1/transactions/{transaction_id}', { params: { path: { transaction_id: id } } }));

  /** Summarize the outcome of the sequential bulk calls as one toast. */
  const summarize = (verb: string, results: readonly PromiseSettledResult<unknown>[]) => {
    const failed = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
    const done = results.length - failed.length;
    const plural = results.length === 1 ? 'transaction' : 'transactions';
    if (failed.length === 0) {
      notify(`${verb} ${done} ${plural}`);
      return;
    }
    const failures = failed.map((result) => failureText(result.reason));
    const listed =
      failures.length > LISTED_FAILURES
        ? `${failures.slice(0, LISTED_FAILURES).join('; ')} and ${failures.length - LISTED_FAILURES} more`
        : failures.join('; ');
    notify(`${verb} ${done} of ${results.length} ${plural}: ${listed}`, {
      title: `Bulk ${verb.toLowerCase()}`,
      kind: 'warning',
    });
  };

  const bulkDelete = async () => {
    if (busy || chosen.length === 0) return;
    const plural = chosen.length === 1 ? 'transaction' : 'transactions';
    const ok = await confirm({
      title: `Delete ${chosen.length} ${plural}?`,
      message: 'Bulk deletion cannot be undone.',
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const results = await Promise.allSettled(chosen.map((transaction) => removeOne(transaction.id)));
      summarize('Deleted', results);
      setSelected(new Set());
      void client.invalidateQueries();
    } finally {
      setBusy(false);
    }
  };

  const bulkRecategorize = async (categoryId: number) => {
    const results = await Promise.allSettled(
      chosen.map((transaction) =>
        unwrap(
          api.PATCH('/api/v1/transactions/{transaction_id}', {
            params: { path: { transaction_id: transaction.id } },
            body: recategorizeBody(transaction, categoryId),
          }),
        ),
      ),
    );
    summarize('Recategorized', results);
    setSelected(new Set());
    void client.invalidateQueries();
  };

  const atEnd = rows.length < PAGE_SIZE;

  return (
    <div className="page">
      <PageHeader title="All transactions" />

      <section className="card transaction-filters" aria-label="Transaction filters">
        <div className="filter-row">
          <TextField
            label="Search"
            type="search"
            value={searchText}
            onChange={(value) => {
              setSearchText(value);
              update({ q: value });
            }}
            placeholder="Description, notes or a memo"
            className="filter-search"
          />
          <div className="segmented filter-presets" role="group" aria-label="Date presets">
            {presets.map((preset) => (
              <button
                key={preset.label}
                type="button"
                className={activePreset?.label === preset.label ? 'active' : ''}
                aria-pressed={activePreset?.label === preset.label}
                onClick={() => update({ from: preset.from, to: preset.to })}
              >
                {preset.label}
              </button>
            ))}
            <button
              type="button"
              className={from === null && to === null ? 'active' : ''}
              aria-pressed={from === null && to === null}
              onClick={() => update({ from: null, to: null })}
            >
              All time
            </button>
          </div>
          <select
            aria-label="Account"
            value={accountId ?? ''}
            onChange={(event) => update({ account: event.target.value || null })}
          >
            <option value="">All accounts</option>
            {(accounts.data ?? []).map((account) => (
              <option key={account.id} value={account.id}>
                {account.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Category"
            value={categoryId ?? ''}
            onChange={(event) => {
              const value = event.target.value || null;
              update({ category: value, ...(value === null ? { sub: null } : {}) });
            }}
          >
            <option value="">All categories</option>
            {tree.map((category) => (
              <option key={category.id} value={category.id}>
                {categoryLabel(category.id, categoryMap)}
              </option>
            ))}
          </select>
          <label className="switch filter-sub">
            <input
              type="checkbox"
              checked={includeSub}
              disabled={categoryId === null}
              onChange={(event) => update({ sub: event.target.checked ? '1' : null })}
            />
            With subcategories
          </label>
          <select
            aria-label="Order"
            value={newestFirst ? 'newest' : 'oldest'}
            onChange={(event) => update({ order: event.target.value === 'oldest' ? 'oldest' : null })}
          >
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
          </select>
          <button
            type="button"
            className="button small"
            aria-expanded={moreFilters}
            onClick={() => setMoreFilters(!moreFilters)}
          >
            {moreFilters ? 'Fewer filters' : 'More filters'}
          </button>
          {filtersActive ? (
            <button
              type="button"
              className="button small"
              onClick={() =>
                update({
                  q: null,
                  from: null,
                  to: null,
                  account: null,
                  category: null,
                  sub: null,
                  min: null,
                  max: null,
                  order: null,
                })
              }
            >
              Clear filters
            </button>
          ) : null}
        </div>
        {moreFilters ? (
          <div className="filter-row filter-advanced">
            <Field label="From">
              {(id) => (
                <input id={id} type="date" value={from ?? ''} onChange={(event) => update({ from: event.target.value || null })} />
              )}
            </Field>
            <Field label="To">
              {(id) => (
                <input id={id} type="date" value={to ?? ''} onChange={(event) => update({ to: event.target.value || null })} />
              )}
            </Field>
            <AmountFilter
              label="Min amount"
              value={minAmount}
              onCommit={(value) => update({ min: value === null ? null : String(value) })}
            />
            <AmountFilter
              label="Max amount"
              value={maxAmount}
              onCommit={(value) => update({ max: value === null ? null : String(value) })}
            />
          </div>
        ) : null}
      </section>

      {chosen.length > 0 ? (
        <div className="bulk-bar" role="status">
          <span>
            {chosen.length} selected
          </span>
          <button type="button" className="button small danger" onClick={() => void bulkDelete()} disabled={busy}>
            Delete
          </button>
          <button type="button" className="button small" onClick={() => setRecategorizing(true)} disabled={busy}>
            Recategorize
          </button>
          <button type="button" className="button small" onClick={() => setSelected(new Set())} disabled={busy}>
            Clear selection
          </button>
        </div>
      ) : null}

      {transactions.isLoading ? (
        <div className="card">
          <Loading />
        </div>
      ) : rows.length === 0 ? (
        <Empty>No transactions match these filters.</Empty>
      ) : (
        <div className="card">
          <table className="table rows-clickable">
            <thead>
              <tr>
                <th className="check-cell">
                  <input
                    type="checkbox"
                    aria-label="Select all on this page"
                    checked={allSelected}
                    ref={(element) => {
                      if (element) element.indeterminate = !allSelected && chosen.length > 0;
                    }}
                    onChange={togglePage}
                  />
                </th>
                <th>Date</th>
                <th>Description</th>
                <th className="hide-sm">Accounts · Category</th>
                <th className="num">Amount</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {rows.map((transaction) => (
                <tr
                  key={transaction.id}
                  tabIndex={0}
                  onClick={() => editors.editTransaction(transaction)}
                  onKeyDown={onEnter(() => editors.editTransaction(transaction))}
                >
                  <td className="check-cell" onClick={(event) => event.stopPropagation()}>
                    <input
                      type="checkbox"
                      aria-label={`Select ${transactionTitle(transaction)}`}
                      checked={selected.has(transaction.id)}
                      onChange={() => toggleRow(transaction.id)}
                    />
                  </td>
                  <td className="nowrap">{shortDate(transaction.date)}</td>
                  <td>
                    {transactionTitle(transaction)}
                    {transaction.schedule_id != null ? (
                      <span className="recurring-mark" title="Recurring" aria-label="recurring">
                        {' '}
                        ↻
                      </span>
                    ) : null}
                    <span className="show-sm muted small">
                      {transactionAccounts(transaction, accountMap)} · {transactionCategory(transaction, categoryMap)}
                    </span>
                  </td>
                  <td className="hide-sm muted">
                    {transactionAccounts(transaction, accountMap)} · {transactionCategory(transaction, categoryMap)}
                  </td>
                  <td className="num">
                    {transaction.kind === 'transfer' ? (
                      <Amount value={transferAmount(transaction)} money={money} muted />
                    ) : (
                      <Amount value={transaction.net_amount} money={money} />
                    )}
                  </td>
                  <td className="actions" onClick={(event) => event.stopPropagation()}>
                    <RowMenu
                      actions={[
                        { label: 'Edit', onSelect: () => editors.editTransaction(transaction) },
                        { label: 'Duplicate', onSelect: () => editors.duplicateTransaction(transaction) },
                        { label: 'Delete', onSelect: () => void removeTransaction(transaction), danger: true },
                      ]}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <nav className="transaction-paging table-footer" aria-label="Transaction pages">
            <button
              type="button"
              className="button small"
              disabled={page === 0}
              onClick={() => goToPage(page)}
            >
              Previous
            </button>
            <span className="small" role="status">
              Page {page + 1}
            </span>
            <button
              type="button"
              className="button small"
              disabled={atEnd}
              onClick={() => goToPage(page + 2)}
            >
              Next
            </button>
          </nav>
        </div>
      )}

      {recategorizing ? (
        <RecategorizeDialog
          count={chosen.length}
          onRecategorize={bulkRecategorize}
          onClose={() => setRecategorizing(false)}
        />
      ) : null}
    </div>
  );
}

/** Picks the category the selected transactions are moved to, then applies it. */
function RecategorizeDialog({
  count,
  onRecategorize,
  onClose,
}: {
  count: number;
  onRecategorize: (categoryId: number) => Promise<void>;
  onClose: () => void;
}) {
  const categories = useCategories();
  const categoryMap = useMemo(() => byId(categories.data), [categories.data]);
  const tree = useMemo(() => categoryTree(categories.data ?? []), [categories.data]);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  return (
    <FormDialog
      open
      onClose={onClose}
      title={`Recategorize ${count} transaction${count === 1 ? '' : 's'}`}
      saveLabel="Recategorize"
      onSubmit={() => {
        if (categoryId === null) throw new InputError('Choose a category.');
        return onRecategorize(categoryId);
      }}
      help="Every external split of the selected transactions moves to this category; the rest stays as it is."
    >
      <SelectField
        label="Category"
        value={categoryId}
        options={tree.map((category) => ({ value: category.id, label: categoryLabel(category.id, categoryMap) }))}
        onChange={setCategoryId}
        placeholder="Choose a category"
      />
    </FormDialog>
  );
}
