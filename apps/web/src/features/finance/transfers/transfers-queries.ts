import { keepPreviousData, type QueryClient } from '@tanstack/react-query'
import { uuidParam } from '@vento/ui/lib/search-params'
import { orpc } from '@/lib/orpc'
import { type TransfersSearch, validateTransfersSearch } from './transfers-search'

/*
 * Transfers to check's reads (B4). No copy here: the route's loader imports it, so the list's
 * request starts beside the page's chunk.
 */

const STALE_MS = 30_000
/** 25 a page, waiting oldest first (the server's order). */
export const TRANSFERS_PAGE_SIZE = 25

export function transfersListInput(search: TransfersSearch & { entity?: string }) {
  return {
    page: search.page ?? 1,
    pageSize: TRANSFERS_PAGE_SIZE,
    entityId: uuidParam(search.entity),
    status: search.status ?? ('waiting' as const),
  }
}

export function transfersListQuery(input: ReturnType<typeof transfersListInput>) {
  return orpc.payments.transferNotices.queryOptions({
    input,
    staleTime: STALE_MS,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

export function noticeQuery(id: string) {
  return orpc.payments.transferNotice.queryOptions({
    input: { id },
    staleTime: STALE_MS,
    retry: 1,
  })
}

/** A sale's waiting notices (a statement line's suggestion). */
export function saleNoticesQuery(subscriptionId: string) {
  return orpc.payments.transferNotices.queryOptions({
    input: { subscriptionId, status: 'waiting', page: 1, pageSize: 5 },
    staleTime: STALE_MS,
    retry: 1,
  })
}

/** Not awaited by the loader: the skeleton shows at once; a failure shows Try again in place. */
export function prefetchTransfers(queryClient: QueryClient, search: Record<string, unknown>) {
  const { item, ...list } = validateTransfersSearch(search)
  const entity = (search as { entity?: string }).entity
  void queryClient.prefetchQuery(transfersListQuery(transfersListInput({ ...list, entity })))
  if (item) void queryClient.prefetchQuery(noticeQuery(item))
}
