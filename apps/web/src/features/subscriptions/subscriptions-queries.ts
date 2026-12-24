import { keepPreviousData, type QueryClient } from '@tanstack/react-query'
import { uuidParam } from '@vento/ui/lib/search-params'
import { orpc } from '@/lib/orpc'
import { type SubscriptionsSearch, validateSubscriptionsSearch } from './subscriptions-search'

/*
 * Subscriptions' reads, shared by the list, the detail, the New subscription flow, the buyer's
 * page, Home and ⌘K. No zod and no copy here: the route's loader imports it.
 */

const STALE_MS = 30_000
export const SUBSCRIPTIONS_PAGE_SIZE = 50

type Shell = { entity?: string; project?: string }

export function subscriptionsListInput(search: SubscriptionsSearch & Shell) {
  const sort: 'subscribed' | 'buyer' | 'price' = search.sort ?? 'subscribed'
  return {
    page: search.page ?? 1,
    pageSize: SUBSCRIPTIONS_PAGE_SIZE,
    q: search.q,
    chip: search.status,
    projectId: uuidParam(search.project),
    entityId: uuidParam(search.entity),
    sort,
    // Newest first, A to Z by buyer, highest price first, unless the address says otherwise.
    dir: search.dir ?? (sort === 'buyer' ? ('asc' as const) : ('desc' as const)),
  }
}

export function subscriptionsListQuery(input: ReturnType<typeof subscriptionsListInput>) {
  return orpc.sales.subscriptions.list.queryOptions({
    input,
    staleTime: STALE_MS,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

export function subscriptionQuery(id: string) {
  return orpc.sales.subscriptions.get.queryOptions({
    input: { id },
    staleTime: STALE_MS,
    retry: 1,
  })
}

/** A buyer's sales on their page (Relationships). */
export function buyerSubscriptionsQuery(contactId: string) {
  return orpc.sales.subscriptions.list.queryOptions({
    input: { contactId, page: 1, pageSize: 10, sort: 'subscribed', dir: 'desc' },
    staleTime: STALE_MS,
    retry: 1,
  })
}

export function draftQuery(unitId: string, contactId: string | undefined) {
  return orpc.sales.subscriptions.draft.queryOptions({
    input: { unitId, contactId },
    // The flow's prices are checked again on create; a fresh read each time the sheet opens.
    staleTime: 0,
    retry: 1,
  })
}

export function prefetchSubscriptions(queryClient: QueryClient, search: Record<string, unknown>) {
  const shell = search as Shell
  void queryClient.prefetchQuery(
    subscriptionsListQuery(
      subscriptionsListInput({ ...validateSubscriptionsSearch(search), ...shell }),
    ),
  )
}

export function prefetchSubscription(queryClient: QueryClient, id: string) {
  void queryClient.prefetchQuery(subscriptionQuery(id))
}
