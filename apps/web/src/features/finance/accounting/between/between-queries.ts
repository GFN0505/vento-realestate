import { keepPreviousData, type QueryClient } from '@tanstack/react-query'
import { orpc } from '@/lib/orpc'
import { betweenInputOf } from './between-search'

/* Between companies' reads, shared by the page and its loader. No zod, no copy. */

export function betweenQuery(input: ReturnType<typeof betweenInputOf>) {
  return orpc.accounting.betweenCompanies.get.queryOptions({
    input,
    staleTime: 30_000,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

/** Not awaited: the skeleton shows at once; a failure shows Try again in place. */
export function prefetchBetween(queryClient: QueryClient, search: Record<string, unknown>) {
  void queryClient.prefetchQuery(betweenQuery(betweenInputOf(search)))
}
