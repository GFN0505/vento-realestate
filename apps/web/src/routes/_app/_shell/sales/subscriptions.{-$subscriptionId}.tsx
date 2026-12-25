import { createFileRoute, notFound } from '@tanstack/react-router'
import { isUuid } from '@vento/ui/lib/search-params'
import { SubscriptionsRoute } from '@/features/subscriptions/subscriptions-door'
import {
  prefetchSubscription,
  prefetchSubscriptions,
} from '@/features/subscriptions/subscriptions-queries'
import type { SubscriptionsSearch } from '@/features/subscriptions/subscriptions-search'

// Sales → Subscriptions (slice 3 plan §8): the list at `/sales/subscriptions` and a subscription at
// `/sales/subscriptions/<id>`, one route with an optional id (each route adds to Home's first
// load). The New subscription flow lives here too (`?sheet=new&unit=…&buyer=…`), opened from a
// unit, a buyer's page or ⌘K. Follows the top bar's company and project.
export const Route = createFileRoute('/_app/_shell/sales/subscriptions/{-$subscriptionId}')({
  staticData: { projectFilter: true },
  // The loader travels with the pages' chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  // Read as typed here and checked in the pages' own chunk (subscriptions-search.ts), so the
  // parser stays out of Home's first load. Unknown values are ignored there.
  validateSearch: (search: Record<string, unknown>) => search as SubscriptionsSearch,
  // Sheets and Ask's `activity` landing aren't deps: neither refetches the page.
  loaderDeps: ({ search: { sheet: _, unit: __, buyer: ___, activity: ____, ...deps } }) => deps,
  // Not awaited: the skeleton shows at once; a failure shows Try again in place.
  loader: ({ context: { queryClient }, params: { subscriptionId }, deps }) => {
    if (subscriptionId === undefined) return prefetchSubscriptions(queryClient, deps)
    if (!isUuid(subscriptionId)) throw notFound()
    prefetchSubscription(queryClient, subscriptionId)
  },
  component: SubscriptionsRoute,
})
