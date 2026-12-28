import type { QueryClient } from '@tanstack/react-query'
import { uuidParam } from '@vento/ui/lib/search-params'
import { orpc } from '@/lib/orpc'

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

/** All companies: each company's lock, without its checklist (each row reads its own). */
export function closeOverviewQuery() {
  return orpc.accounting.close.overview.queryOptions({
    input: {},
    staleTime: 30_000,
    retry: 1,
  })
}

/** Not awaited: the skeleton shows at once; a failure shows Try again in place. */
export function prefetchClose(queryClient: QueryClient, search: Record<string, unknown>) {
  const entityId = uuidParam(search.entity)
  if (!entityId) return prefetchOverview(queryClient)
  void queryClient.prefetchQuery(closeCompanyQuery(entityId))
}

/** The overview, then each row's checklist as soon as it lands, before the page chunk asks. */
function prefetchOverview(queryClient: QueryClient) {
  void queryClient
    .fetchQuery(closeOverviewQuery())
    .then((overview) => {
      for (const row of overview.rows) {
        if (row.next)
          void queryClient.prefetchQuery(closeChecklistQuery(row.entityId, row.next.through))
      }
    })
    .catch(() => {})
}
