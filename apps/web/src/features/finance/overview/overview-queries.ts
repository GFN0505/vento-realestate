import type { QueryClient } from '@tanstack/react-query'
import { uuidParam } from '@vento/ui/lib/search-params'
import { orpc } from '@/lib/orpc'

/*
 * The Finance overview's read (Finance slice 1). No zod and no copy here: the route's loader
 * imports it. Cached for 30 seconds, so a weak connection shows the last figures at once.
 */

const STALE_MS = 30_000

type Shell = { entity?: string }

export function overviewQuery(entity: string | undefined) {
  return orpc.finance.overview.queryOptions({
    input: { entityId: uuidParam(entity) },
    staleTime: STALE_MS,
    retry: 1,
  })
}

export function prefetchOverview(queryClient: QueryClient, search: Record<string, unknown>) {
  void queryClient.prefetchQuery(overviewQuery((search as Shell).entity))
}
