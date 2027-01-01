import { keepPreviousData, type QueryClient } from '@tanstack/react-query'
import { uuidParam } from '@vento/ui/lib/search-params'
import { orpc } from '@/lib/orpc'
import { type ReceiptsSearch, validateReceiptsSearch } from './receipts-search'

/*
 * Receipts' reads, shared by the list, a receipt, the subscription's Payments card and ⌘K. No zod
 * and no copy here: the route's loader imports it.
 */

const STALE_MS = 30_000
export const RECEIPTS_PAGE_SIZE = 50

type Shell = { entity?: string }

export function receiptsListInput(search: ReceiptsSearch & Shell) {
  return {
    page: search.page ?? 1,
    pageSize: RECEIPTS_PAGE_SIZE,
    q: search.q,
    status: search.status,
    from: search.from,
    to: search.to,
    entityId: uuidParam(search.entity),
    sort: 'newest' as const,
  }
}

export function receiptsListQuery(input: ReturnType<typeof receiptsListInput>) {
  return orpc.finance.receipts.list.queryOptions({
    input,
    staleTime: STALE_MS,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

export function receiptQuery(id: string) {
  return orpc.finance.receipts.get.queryOptions({
    input: { id },
    staleTime: STALE_MS,
    retry: 1,
  })
}

/** A subscription's receipts (Sales view), on its page. */
export function subscriptionReceiptsQuery(subscriptionId: string) {
  return orpc.sales.subscriptions.receipts.queryOptions({
    input: { subscriptionId },
    staleTime: STALE_MS,
    retry: 1,
  })
}

/**
 * Everything a receipt changes: receipts, accounts' use, subscriptions and their money, and the
 * buyers' transfer notices and Paid twice? checks it may close or raise (B4).
 */
export function moneyKeys() {
  return [orpc.finance.key(), orpc.sales.subscriptions.key(), orpc.payments.key()]
}

export function prefetchReceipts(queryClient: QueryClient, search: Record<string, unknown>) {
  const shell = search as Shell
  void queryClient.prefetchQuery(
    receiptsListQuery(
      receiptsListInput({ ...validateReceiptsSearch(search), entity: shell.entity }),
    ),
  )
}

export function prefetchReceipt(queryClient: QueryClient, id: string) {
  void queryClient.prefetchQuery(receiptQuery(id))
}
