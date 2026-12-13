import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { moneyText } from '@vento/shared'
import { StatusBadge } from '@/components/status-badge'
import { statusBadge } from './subscription-words'
import { buyerSubscriptionsQuery } from './subscriptions-queries'

const link =
  'rounded-sm font-semibold text-link underline underline-offset-4 outline-hidden hover:decoration-2 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring'

/**
 * A buyer's subscriptions on their page (board ContactProfile, Relationships): "SUB-0142 · A-14 ·
 * ₦95,200,000.00 · Offered", newest first. Only the sales the viewer's limits let them see.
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
    <ul className="mt-1 flex flex-col gap-1.5 sm:items-end">
      {items.map((s) => {
        const badge = statusBadge(s.status)
        return (
          <li key={s.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
            <Link
              to="/sales/subscriptions/{-$subscriptionId}"
              params={{ subscriptionId: s.id }}
              preload="intent"
              className={link}
            >
              {s.number}
            </Link>
            <span className="tabular-nums">
              {s.unit.number} · {moneyText(s.contractPrice, s.currency)}
            </span>
            <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
          </li>
        )
      })}
      {(query.data?.total ?? 0) > items.length && (
        <li className="text-muted-foreground text-xs">
          and {(query.data?.total ?? 0) - items.length} more
        </li>
      )}
    </ul>
  )
}
