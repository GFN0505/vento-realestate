import type { QueryClient } from '@tanstack/react-query'
import { uuidParam } from '@vento/ui/lib/search-params'
import { orpc } from '@/lib/orpc'
import { booksListQuery } from '../books/books-queries'

/* Month locking's reads, shared by the page and its loader. No zod, no copy. */

export function closeCompanyQuery(entityId: string) {
  return orpc.accounting.close.company.queryOptions({
    input: { entityId },
    staleTime: 30_000,
    retry: 1,
  })
}

export function closeChecklistQuery(entityId: string, through: string) {
  return orpc.accounting.close.checklist.queryOptions({
    input: { entityId, through },
    staleTime: 30_000,
    retry: 1,
  })
}

/** Not awaited: the skeleton shows at once; a failure shows Try again in place. */
export function prefetchClose(queryClient: QueryClient, search: Record<string, unknown>) {
  const entityId = uuidParam(search.entity)
  if (!entityId) return void queryClient.prefetchQuery(booksListQuery())
  void queryClient.prefetchQuery(closeCompanyQuery(entityId))
}
