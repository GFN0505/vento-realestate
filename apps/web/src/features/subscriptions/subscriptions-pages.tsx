import { SubscriptionPage } from './detail/subscription-page'
import { SubscriptionsPage } from './list/subscriptions-page'
import { LazyNewSubscription } from './new/new-subscription-lazy'
import { subscriptionsRoute } from './subscriptions-route'
import { validateSubscriptionsSearch } from './subscriptions-search'
import { useSubscriptionsAddress } from './use-subscriptions-address'

type Shell = { entity?: string; project?: string }

/**
 * `/sales/subscriptions` is the list, `/sales/subscriptions/<id>` a subscription: one route, one
 * chunk. The New subscription flow opens over either from the address.
 */
export function SubscriptionsPages() {
  const { subscriptionId } = subscriptionsRoute.useParams()
  const raw = subscriptionsRoute.useSearch() as Record<string, unknown> & Shell
  const search = { ...validateSubscriptionsSearch(raw), entity: raw.entity, project: raw.project }
  const address = useSubscriptionsAddress()
  return (
    <>
      {subscriptionId ? (
        <SubscriptionPage
          key={subscriptionId}
          id={subscriptionId}
          sheet={search.sheet}
          allocate={search.allocate}
          again={search.again}
        />
      ) : (
        <SubscriptionsPage search={search} />
      )}
      <LazyNewSubscription
        open={search.sheet === 'new'}
        unitId={search.unit}
        buyerId={search.buyer}
        planId={search.plan}
        projectId={search.project}
        onPick={address.pick}
        onClose={address.closeSheet}
      />
    </>
  )
}
