import {
  keepPreviousData,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
  type QueryKey,
  type UseQueryResult,
} from '@tanstack/react-query';
import { useMemo } from 'react';
import type { Day } from '../lib/dates';
import { MoneyFormat, NUMBER_FORMATS } from '../lib/money';
import { deriveRecentUsage, type RecentUsage } from '../lib/recentUsage';
import { applyMove, type Positioned } from '../lib/reorder';
import { useDebounced } from '../lib/useDebounced';
import { unwrap, type ApiClient } from './client';
import { useApi } from './context';
import type { DebtPlanIn, DebtPlanStateIn, LatestPrice, Security } from './types';

/**
 * Every write can change balances, summaries and valuations everywhere, so a
 * successful mutation simply refetches all the data on screen.
 */
export function useApiMutation<TVariables, TResult = unknown>(
  run: (api: ApiClient, variables: TVariables) => Promise<TResult>,
) {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (variables: TVariables) => run(api, variables),
    onSuccess: () => client.invalidateQueries(),
  });
}

export interface Move {
  id: number;
  /** New 1-based position among its siblings. */
  position: number;
}

/**
 * Move an item of the list cached under `queryKey`: the new order shows at
 * once, and the old one comes back if the server refuses the move.
 */
export function useOptimisticMove<T extends Positioned>(
  queryKey: QueryKey,
  run: (api: ApiClient, move: Move) => Promise<unknown>,
  sameGroup?: (a: T, b: T) => boolean,
) {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (move: Move) => run(api, move),
    onMutate: async ({ id, position }) => {
      await client.cancelQueries({ queryKey });
      const previous = client.getQueryData<T[]>(queryKey);
      if (previous) client.setQueryData(queryKey, applyMove(previous, id, position, sameGroup));
      return { previous };
    },
    onError: (_error, _move, context) => {
      if (context?.previous) client.setQueryData(queryKey, context.previous);
    },
    onSettled: () => client.invalidateQueries(),
  });
}

export function useSettings() {
  const api = useApi();
  return useQuery({
    queryKey: ['settings'],
    queryFn: () => unwrap(api.GET('/api/v1/settings')),
    staleTime: 60_000,
  });
}

const DEFAULT_MONEY = new MoneyFormat('€', 2);

export function useMoney(): MoneyFormat {
  const { data } = useSettings();
  return useMemo(() => {
    if (!data) return DEFAULT_MONEY;
    const separators = NUMBER_FORMATS[data.number_format];
    return new MoneyFormat(
      data.currency,
      data.minor_digits,
      separators?.decimalSep,
      separators?.groupSep,
    );
  }, [data]);
}

export function useMe() {
  const api = useApi();
  return useQuery({ queryKey: ['me'], queryFn: () => unwrap(api.GET('/api/v1/me')), staleTime: Infinity });
}

export function useAccounts(includeClosed = true) {
  const api = useApi();
  return useQuery({
    queryKey: ['accounts', includeClosed],
    queryFn: () => unwrap(api.GET('/api/v1/accounts', { params: { query: { include_closed: includeClosed } } })),
  });
}

export function useCategories() {
  const api = useApi();
  return useQuery({ queryKey: ['categories'], queryFn: () => unwrap(api.GET('/api/v1/categories')) });
}

export function usePeriods() {
  const api = useApi();
  return useQuery({ queryKey: ['periods'], queryFn: () => unwrap(api.GET('/api/v1/periods')) });
}

/** Periods covering a day, most recently started first. */
export function usePeriodsOn(day: Day) {
  const api = useApi();
  return useQuery({
    queryKey: ['periods', 'on', day],
    queryFn: () => unwrap(api.GET('/api/v1/periods', { params: { query: { on: day } } })),
    placeholderData: keepPreviousData,
  });
}

export function usePeriodSummary(periodId: number | null) {
  const api = useApi();
  return useQuery({
    queryKey: ['period-summary', periodId],
    queryFn: () =>
      unwrap(api.GET('/api/v1/periods/{period_id}/summary', { params: { path: { period_id: periodId! } } })),
    enabled: periodId !== null,
    placeholderData: keepPreviousData,
  });
}

export function useBudgetReport(periodId: number | null) {
  const api = useApi();
  return useQuery({
    queryKey: ['budget-report', periodId],
    queryFn: () =>
      unwrap(api.GET('/api/v1/periods/{period_id}/budget-report', { params: { path: { period_id: periodId! } } })),
    enabled: periodId !== null,
    placeholderData: keepPreviousData,
  });
}

export interface TransactionFilter {
  start?: Day;
  end?: Day;
  account_id?: number;
  category_id?: number;
  /** With `category_id`, also match its subcategories. */
  include_subcategories?: boolean;
  text?: string;
  newest_first?: boolean;
}

export function useTransactions(filter: TransactionFilter, enabled = true) {
  const api = useApi();
  return useQuery({
    queryKey: ['transactions', filter],
    queryFn: () => unwrap(api.GET('/api/v1/transactions', { params: { query: filter } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** The filters and the paging of the unified transaction list. */
export interface TransactionQuery extends TransactionFilter {
  /** Smallest net amount to include, in minor units (inclusive). */
  min_amount?: number;
  /** Largest net amount to include, in minor units (inclusive). */
  max_amount?: number;
  /** How many transactions the server returns. */
  limit?: number;
  /** How many results to skip (for paging). */
  offset?: number;
}

/**
 * One page of the transaction list: filtering and paging happen on the server,
 * so the key carries every filter and the page.
 */
export function useTransactionPage(query: TransactionQuery) {
  const api = useApi();
  return useQuery({
    queryKey: ['transactions', query],
    queryFn: () => unwrap(api.GET('/api/v1/transactions', { params: { query } })),
    placeholderData: keepPreviousData,
  });
}

/** How many results the palette shows, and how long it waits for typing to stop. */
const SEARCH_LIMIT = 10;
const SEARCH_DEBOUNCE_MS = 250;

/**
 * The most recent transactions matching `text`, for the command palette. Only
 * runs while `enabled` and the text is not empty, so opening the palette or
 * typing a plain command never costs a request. Errors stay out of the toasts:
 * the commands above the results keep working all the same.
 */
export function useTransactionSearch(text: string, enabled: boolean) {
  const api = useApi();
  const term = useDebounced(text.trim(), SEARCH_DEBOUNCE_MS);
  return useQuery({
    queryKey: ['transaction-search', term],
    queryFn: () =>
      unwrap(
        api.GET('/api/v1/transactions', {
          params: { query: { text: term, newest_first: true, limit: SEARCH_LIMIT } },
        }),
      ),
    enabled: enabled && term.length > 0,
    retry: false,
    meta: { quiet: true },
  });
}

export function useBalances(asOf?: Day) {
  const api = useApi();
  return useQuery({
    queryKey: ['balances', asOf ?? null],
    queryFn: () =>
      unwrap(api.GET('/api/v1/accounts/balances', { params: { query: { as_of: asOf, include_closed: false } } })),
    placeholderData: keepPreviousData,
  });
}

/** Average monthly flow and current debt of every open account, for forecasts. */
export function useAccountTrends(today: Day) {
  const api = useApi();
  return useQuery({
    queryKey: ['account-trends', today],
    queryFn: () => unwrap(api.GET('/api/v1/accounts/trends', { params: { query: { today } } })),
    placeholderData: keepPreviousData,
  });
}

/** Market value of every open account, as of a day. */
export function useValuations(asOf?: Day) {
  const api = useApi();
  return useQuery({
    queryKey: ['valuations', asOf ?? null],
    queryFn: () => unwrap(api.GET('/api/v1/investments/valuations', { params: { query: { as_of: asOf } } })),
    placeholderData: keepPreviousData,
  });
}

/** Net worth with holdings at market value. */
export function useNetWorth(asOf?: Day) {
  const api = useApi();
  return useQuery({
    queryKey: ['net-worth', asOf ?? null],
    queryFn: () => unwrap(api.GET('/api/v1/investments/net-worth', { params: { query: { as_of: asOf } } })),
    placeholderData: keepPreviousData,
  });
}

/** Cash flows and balances of `count` months or periods, `offset` of them back from today's. */
export function useHistory(by: 'month' | 'period', count: number, offset: number, today: Day) {
  const api = useApi();
  return useQuery({
    queryKey: ['history', by, count, offset, today],
    queryFn: () => unwrap(api.GET('/api/v1/reports/history', { params: { query: { by, count, offset, today } } })),
    placeholderData: keepPreviousData,
  });
}

export function useRegister(accountId: number) {
  const api = useApi();
  return useQuery({
    queryKey: ['register', accountId],
    queryFn: () =>
      unwrap(api.GET('/api/v1/accounts/{account_id}/register', { params: { path: { account_id: accountId } } })),
  });
}

export function useSecurities() {
  const api = useApi();
  return useQuery({ queryKey: ['securities'], queryFn: () => unwrap(api.GET('/api/v1/securities')) });
}

/** Latest price of each security, keyed by security id. */
export function useLatestPrices(securities: readonly Security[] | undefined): Map<number, LatestPrice> {
  const api = useApi();
  const results: UseQueryResult<LatestPrice>[] = useQueries({
    queries: (securities ?? []).map((security) => ({
      queryKey: ['latest-price', security.id],
      queryFn: () =>
        unwrap(
          api.GET('/api/v1/securities/{security_id}/latest-price', {
            params: { path: { security_id: security.id } },
          }),
        ),
    })),
  });
  const map = new Map<number, LatestPrice>();
  (securities ?? []).forEach((security, index) => {
    const data = results[index]?.data;
    if (data) map.set(security.id, data);
  });
  return map;
}

export function usePriceProviders() {
  const api = useApi();
  return useQuery({
    queryKey: ['providers', 'prices'],
    queryFn: () => unwrap(api.GET('/api/v1/providers/prices')),
    staleTime: Infinity,
  });
}

export function useRateProviders() {
  const api = useApi();
  return useQuery({
    queryKey: ['providers', 'rates'],
    queryFn: () => unwrap(api.GET('/api/v1/providers/rates')),
    staleTime: Infinity,
  });
}

export function useSchedules() {
  const api = useApi();
  return useQuery({ queryKey: ['schedules'], queryFn: () => unwrap(api.GET('/api/v1/schedules')) });
}

/** Every savings goal with its monthly amount, grouped by account, as of `today`. */
export function useGoalReport(today: Day) {
  const api = useApi();
  return useQuery({
    queryKey: ['goal-report', today],
    queryFn: () => unwrap(api.GET('/api/v1/goals/report', { params: { query: { today } } })),
    placeholderData: keepPreviousData,
  });
}

/** Days on which active recurring transactions fall between `start` and `end`; disabled when `start > end`. */
export function useOccurrences(start: Day, end: Day, enabled = true) {
  const api = useApi();
  return useQuery({
    queryKey: ['occurrences', start, end],
    queryFn: () => unwrap(api.GET('/api/v1/schedules/occurrences', { params: { query: { start, end } } })),
    enabled: enabled && start <= end,
    placeholderData: keepPreviousData,
  });
}

/** Open liabilities with debt terms, and when each is paid off at its minimum payment. */
export function useDebts(today: Day) {
  const api = useApi();
  return useQuery({
    queryKey: ['debts', today],
    queryFn: () => unwrap(api.GET('/api/v1/debts', { params: { query: { today } } })),
    placeholderData: keepPreviousData,
  });
}

/** The payoff plan (highest interest rate first) for the given options. */
export function useDebtPlan(body: DebtPlanIn, enabled = true) {
  const api = useApi();
  return useQuery({
    queryKey: ['debt-plan', body],
    queryFn: () => unwrap(api.POST('/api/v1/debts/plan', { body })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** The payoff planner state saved in the book: threshold, selection and one-off payments. */
export function useDebtPlanState() {
  const api = useApi();
  return useQuery({
    queryKey: ['debt-plan-state'],
    queryFn: () => unwrap(api.GET('/api/v1/debts/plan-state')),
  });
}

/** Replace the payoff planner state saved in the book. */
export function useSaveDebtPlanState() {
  return useApiMutation((api, body: DebtPlanStateIn) =>
    unwrap(api.PUT('/api/v1/debts/plan-state', { body })),
  );
}

/** How many of the newest transactions the quick-entry defaults look at. */
const RECENT_USAGE_LIMIT = 200;

/**
 * The account used most recently and the most frequent categories, derived
 * from the newest transactions of the book. Cached under its own key: the
 * transaction form reads it whenever it opens, and a successful save
 * invalidates it like the rest of the data.
 */
export function useRecentUsage(today: Day): RecentUsage {
  const api = useApi();
  const { data } = useQuery({
    queryKey: ['recent-usage'],
    queryFn: () =>
      unwrap(
        api.GET('/api/v1/transactions', {
          params: { query: { newest_first: true, limit: RECENT_USAGE_LIMIT } },
        }),
      ),
    placeholderData: keepPreviousData,
  });
  return useMemo(() => deriveRecentUsage(data ?? [], today), [data, today]);
}

/** How a payment into a loan divides into interest and principal; disabled without an amount. */
export function useLoanSplit(
  accountId: number | null,
  date: Day | null,
  amount: number | null,
  excludeTransactionId?: number | null,
) {
  const api = useApi();
  return useQuery({
    queryKey: ['loan-split', accountId, date, amount, excludeTransactionId ?? null],
    queryFn: () =>
      unwrap(
        api.GET('/api/v1/debts/{account_id}/payment-split', {
          params: {
            path: { account_id: accountId! },
            query: { date: date!, amount: amount!, exclude_transaction_id: excludeTransactionId ?? undefined },
          },
        }),
      ),
    enabled: accountId !== null && date !== null && amount !== null && amount > 0,
    placeholderData: keepPreviousData,
  });
}
