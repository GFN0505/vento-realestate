import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { moneyText } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { statusBadge } from './subscription-words'
import { buyerSubscriptionsQuery } from './subscriptions-queries'

const link =
  'rounded-sm font-semibold text-link underline underline-offset-4 outline-hidden hover:decoration-2 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring'

/**
 * A buyer's subscriptions on their page (board ContactProfile, Relationships): "SUB-0142  A-14" on the
 * left, "₦95,200,000.00 Offered" on the right, newest first. Only the sales the viewer's limits let them see.
 */
export function BuyerSales({ contactId, firstName }: { contactId: string; firstName: string }) {
  const query = useQuery(buyerSubscriptionsQuery(contactId))
  const items = query.data?.items
  if (query.isError) {
    return <span className="block text-muted-foreground text-xs">Subscriptions couldn't load.</span>
  }
  if (!items) return <span aria-hidden className="block h-4 w-40 animate-pulse rounded bg-muted" />
  if (items.length === 0) {
    return (
      <span className="block text-muted-foreground text-xs">
        Subscriptions appear here once you sell to {firstName}.
      </span>
    )
  }
  return (
    <ul className="mt-1 flex w-full flex-col divide-y">
      {items.map((s) => {
        const badge = statusBadge(s.status, s.allocated)
        return (
          <li key={s.id} className="flex items-center justify-between gap-3 py-1.5 text-xs">
            <span className="flex min-w-0 items-baseline gap-2">
              <Link
                to="/sales/subscriptions/{-$subscriptionId}"
                params={{ subscriptionId: s.id }}
                preload="intent"
                className={link}
              >
                {s.number}
              </Link>
              <span className="truncate text-muted-foreground">{s.unit.number}</span>
            </span>
            <span className="flex shrink-0 items-center gap-2">
              <span className="font-medium tabular-nums">
                {moneyText(s.contractPrice, s.currency)}
              </span>
              <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
            </span>
          </li>
        )
      })}
      {(query.data?.total ?? 0) > items.length && (
        <li className="py-1.5 text-muted-foreground text-xs">
          and {(query.data?.total ?? 0) - items.length} more
        </li>
      )}
    </ul>
  )
}
