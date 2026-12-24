import { keepPreviousData, type QueryClient } from '@tanstack/react-query'
import { uuidParam } from '@vento/ui/lib/search-params'
import { orpc } from '@/lib/orpc'
import { type OverdueSearch, validateOverdueSearch } from './overdue-search'

/*
 * Overdue buyers' reads, shared by the page, the sheets and the sale's Calls and reminders card.
 * No zod and no copy here: the route's loader imports it.
 */

const STALE_MS = 30_000
/** A page of 25 is about 18 KB; 100 would pass the API's 50 KB budget (plan §8, perf). */
export const OVERDUE_PAGE_SIZE = 25

type Shell = { entity?: string; project?: string }

export function overdueListInput(search: Omit<OverdueSearch, 'sheet' | 'sale'> & Shell) {
  return {
    page: search.page ?? 1,
    pageSize: OVERDUE_PAGE_SIZE,
    q: search.q,
    bucket: search.bucket,
    segment: search.segment,
    sort: search.sort ?? ('oldest' as const),
    entityId: uuidParam(search.entity),
    projectId: uuidParam(search.project),
  }
}

export function overdueListQuery(input: ReturnType<typeof overdueListInput>) {
  return orpc.sales.overdue.list.queryOptions({
    input,
    staleTime: STALE_MS,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

export function contactHistoryQuery(subscriptionId: string) {
  return orpc.sales.calls.history.queryOptions({
    input: { subscriptionId },
    staleTime: STALE_MS,
    retry: 1,
  })
}

export function prefetchOverdue(queryClient: QueryClient, search: Record<string, unknown>) {
  const shell = search as Shell
  void queryClient.prefetchQuery(
    overdueListQuery(overdueListInput({ ...validateOverdueSearch(search), ...shell })),
  )
}

/**
 * After a call, a removed note or a reminder: the list's last contact, the sale's card, Home's
 * promise queue, and the subscription itself.
 */
export function invalidateChase(queryClient: QueryClient): void {
  for (const queryKey of [
    orpc.sales.overdue.key(),
    orpc.sales.calls.key(),
    orpc.sales.home.key(),
    orpc.sales.subscriptions.get.key(),
  ]) {
    void queryClient.invalidateQueries({ queryKey })
  }
}
