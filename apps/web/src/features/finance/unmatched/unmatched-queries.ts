import { keepPreviousData, type QueryClient } from '@tanstack/react-query'
import { uuidParam } from '@vento/ui/lib/search-params'
import { orpc } from '@/lib/orpc'
import { type UnmatchedSearch, validateUnmatchedSearch } from './unmatched-search'

/*
 * Unmatched money in's reads (Finance slice 12 plan §4). No copy here: the route's loader imports
 * it, and so does Receipts' link (the same first page, so opening the queue from there is
 * instant).
 */

const STALE_MS = 30_000
/** 25 a page, oldest first (plan §7). */
export const UNMATCHED_PAGE_SIZE = 25

type Shell = { entity?: string }

export function unmatchedListInput(search: Omit<UnmatchedSearch, 'item'> & Shell) {
  return {
    page: search.page ?? 1,
    pageSize: UNMATCHED_PAGE_SIZE,
    entityId: uuidParam(search.entity),
    reason: search.reason,
  }
}

export function unmatchedListQuery(input: ReturnType<typeof unmatchedListInput>) {
  return orpc.paystack.unmatched.queryOptions({
    input,
    staleTime: STALE_MS,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

export function unmatchedItemQuery(id: string) {
  return orpc.paystack.unmatchedItem.queryOptions({
    input: { id },
    staleTime: STALE_MS,
    retry: 1,
  })
}

/** Not awaited by the loader: the skeleton shows at once; a failure shows Try again in place. */
export function prefetchUnmatched(queryClient: QueryClient, search: Record<string, unknown>) {
  const { item: _, ...list } = validateUnmatchedSearch(search)
  const entity = (search as Shell).entity
  void queryClient.prefetchQuery(unmatchedListQuery(unmatchedListInput({ ...list, entity })))
}
