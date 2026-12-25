import type { QueryClient } from '@tanstack/react-query'
import { uuidParam } from '@vento/ui/lib/search-params'
import { booksQuery, openingsQuery } from '../books-queries'

/** Not awaited: the skeleton shows at once; a failure shows Try again in place. */
export function prefetchOpening(queryClient: QueryClient, search: Record<string, unknown>) {
  const entityId = uuidParam(search.entity)
  if (!entityId) return
  void queryClient.prefetchQuery(openingsQuery(entityId))
  void queryClient.prefetchQuery(booksQuery(entityId))
}
