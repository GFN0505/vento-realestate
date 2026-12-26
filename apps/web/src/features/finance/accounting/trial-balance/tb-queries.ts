import { keepPreviousData, type QueryClient } from '@tanstack/react-query'
import { uuidParam } from '@vento/ui/lib/search-params'
import { orpc } from '@/lib/orpc'
import { booksListQuery } from '../books/books-queries'
import { tbInput, validateTbSearch } from './tb-search'

/* The trial balance's read, shared by the page and its loader. No zod, no copy. */

export function tbQuery(input: ReturnType<typeof tbInput>) {
  return orpc.accounting.trialBalance.get.queryOptions({
    input,
    staleTime: 30_000,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

/** Not awaited: the skeleton shows at once; a failure shows Try again in place. */
export function prefetchTb(queryClient: QueryClient, search: Record<string, unknown>) {
  const entityId = uuidParam(search.entity)
  if (!entityId) return void queryClient.prefetchQuery(booksListQuery())
  void queryClient.prefetchQuery(tbQuery(tbInput(entityId, validateTbSearch(search))))
}
