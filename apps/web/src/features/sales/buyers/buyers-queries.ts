import { keepPreviousData, type QueryClient } from '@tanstack/react-query'
import { orpc } from '@/lib/orpc'
import { type BuyersSearch, validateBuyersSearch } from './buyers-search'

/*
 * Buyers' reads, shared by the page and the sheets. No zod and no copy here: the route's loader
 * imports it.
 */

const STALE_MS = 30_000
export const BUYERS_PAGE_SIZE = 50

export function buyersListInput(search: Omit<BuyersSearch, 'sheet'>) {
  const sort = search.sort ?? 'name'
  return {
    page: search.page ?? 1,
    pageSize: BUYERS_PAGE_SIZE,
    q: search.q,
    kyc: search.kyc,
    segment: search.segment,
    archived: search.archived === true,
    sort,
    // Newest first when sorted by date, A to Z by name, unless the address says otherwise.
    dir: search.dir ?? (sort === 'name' ? ('asc' as const) : ('desc' as const)),
  }
}

export function buyersListQuery(input: ReturnType<typeof buyersListInput>) {
  return orpc.sales.buyers.list.queryOptions({
    input,
    staleTime: STALE_MS,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

export function prefetchBuyers(queryClient: QueryClient, search: Record<string, unknown>) {
  void queryClient.prefetchQuery(buyersListQuery(buyersListInput(validateBuyersSearch(search))))
}

/**
 * After any buyer write: the Buyers list, the directory, every profile and the KYC cards (an
 * archived buyer's card loses its actions at once).
 */
export function invalidateBuyers(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: orpc.sales.buyers.key() })
  void queryClient.invalidateQueries({ queryKey: orpc.sales.contacts.key() })
  void queryClient.invalidateQueries({ queryKey: orpc.sales.kyc.key() })
}
