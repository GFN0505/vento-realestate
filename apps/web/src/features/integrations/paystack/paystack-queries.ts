import { keepPreviousData, type QueryClient } from '@tanstack/react-query'
import type { PaystackCompanyCard } from '@vento/shared'
import { uuidParam } from '@vento/ui/lib/search-params'
import { orpc } from '@/lib/orpc'
import { createPoller } from '@/lib/poll'
import type { AccountsChip } from './paystack-search'

/*
 * Paystack's reads (Finance slice 11 plan §4), shared by the page, its sheets, the panel and the
 * route's loader. No copy here: the loader imports it. While buyers' accounts are being given out
 * the cards are read again, every 5 seconds at first, slower after a while and not at all after
 * 10 minutes: Paystack takes about 7 minutes for 1,000 buyers, and a stuck run never keeps a
 * phone polling.
 */

const STALE_MS = 30_000
export const POLL_MS = 5_000
export const POLL_FOR_MS = 600_000
/** One page holds every company a developer group has (the server allows 50). */
const COMPANIES_PAGE_SIZE = 50
export const ACCOUNTS_PAGE_SIZE = 25
/** 5 s, doubling every minute up to 20 s, then stopping after 10 minutes. */
const poller = createPoller({
  every: POLL_MS,
  slowerEvery: 60_000,
  max: 20_000,
  stopAfter: POLL_FOR_MS,
})

/** The next poll for a read that is (or isn't) giving out accounts, or false to stop. */
export const pollEvery = poller.pollEvery
/**
 * Accounts are being given out again (Try again, a request sent, an approval): the cards and the
 * panel poll afresh. Call before `invalidatePaystack`.
 */
export const restartPaystackPolling = poller.restart

/** Some company's buyers are still getting their accounts. */
export const assigning = (cards: readonly PaystackCompanyCard[] | undefined): boolean =>
  cards?.some((c) => c.connection?.status === 'live' && c.connection.virtualAccounts.pending > 0) ??
  false

export function paystackCompaniesQuery(entity: string | undefined) {
  return orpc.paystack.companies.queryOptions({
    input: { entityId: uuidParam(entity), page: 1, pageSize: COMPANIES_PAGE_SIZE },
    staleTime: STALE_MS,
    retry: 1,
    placeholderData: keepPreviousData,
    refetchInterval: (q) => pollEvery(q.queryHash, assigning(q.state.data?.items)),
  })
}

/** Not awaited by the loader: the skeleton shows at once; a failure shows Try again in place. */
export function prefetchPaystack(queryClient: QueryClient, entity: string | undefined) {
  void queryClient.prefetchQuery(paystackCompaniesQuery(entity))
}

/**
 * One chip's page of buyers. While the company's buyers are still getting accounts (`assigning`,
 * from its card) the page is read again on the cards' clock, so rows move between chips.
 */
export function virtualAccountsQuery(
  entityId: string,
  status: AccountsChip,
  page: number,
  assigning = false,
) {
  return orpc.paystack.virtualAccounts.queryOptions({
    input: { entityId, status, page, pageSize: ACCOUNTS_PAGE_SIZE },
    staleTime: STALE_MS,
    retry: 1,
    placeholderData: keepPreviousData,
    refetchInterval: (q) => pollEvery(q.queryHash, assigning),
  })
}

/** The buyer's own account on the sale page, or null (Sales view). */
export function saleAccountQuery(subscriptionId: string) {
  return orpc.paystack.saleAccount.queryOptions({
    input: { subscriptionId },
    staleTime: 60_000,
    retry: 1,
  })
}

/**
 * After a test, a request, a disconnect or Try again: the cards, the panel and the checklist.
 * `poll` when accounts are being given out again, so a read that gave up polls afresh.
 */
export function invalidatePaystack(queryClient: QueryClient, { poll = false } = {}) {
  if (poll) restartPaystackPolling()
  void queryClient.invalidateQueries({ queryKey: orpc.paystack.key() })
  void queryClient.invalidateQueries({ queryKey: orpc.checklist.key() })
}

/** Paystack settlements, 25 a page, newest first (Finance slice 13). */
export const SETTLEMENTS_PAGE_SIZE = 25

export function settlementsQuery(entityId: string, flagged: boolean, page: number) {
  return orpc.paystack.settlements.queryOptions({
    input: { entityId, flagged, page, pageSize: SETTLEMENTS_PAGE_SIZE },
    staleTime: STALE_MS,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}
