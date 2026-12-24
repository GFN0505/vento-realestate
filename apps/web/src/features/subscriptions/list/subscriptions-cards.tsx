import { Link } from '@tanstack/react-router'
import { moneyText, type SubscriptionRow } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { ChevronRightIcon } from 'lucide-react'
import { statusBadge } from '../subscription-words'

/** Phones: one card per subscription (buyer and status, then unit, price and paid). */
export function SubscriptionsCards({ rows }: { rows: readonly SubscriptionRow[] }) {
  return (
    <ul aria-label="Subscriptions" className="flex flex-col gap-2">
      {rows.map((s) => {
        const badge = statusBadge(s.status, s.allocated)
        return (
          <li key={s.id}>
            <Link
              to="/sales/subscriptions/{-$subscriptionId}"
              params={{ subscriptionId: s.id }}
              preload="intent"
              className="flex min-h-14 w-full items-center gap-3 rounded-xl border bg-card px-3.5 py-3 text-left outline-hidden transition-colors active:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0 font-semibold text-sm">{s.buyer.name}</span>
                  <span className="flex shrink-0 gap-1">
                    {s.overdue && <StatusBadge tone="rose">Overdue</StatusBadge>}
                    <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                  </span>
                </span>
                <span className="text-muted-foreground text-xs tabular-nums">
                  {s.number} · {s.unit.number} · {s.project.name}
                  {s.imported && ' · Imported'}
                </span>
                <span className="text-xs tabular-nums">
                  <span className="font-medium">{moneyText(s.contractPrice, s.currency)}</span>
                  <span className="text-muted-foreground">
                    {s.status === 'cancelled' || s.status === 'defaulted'
                      ? ' · Ended'
                      : ` · ${s.percentPaid}% paid`}
                  </span>
                </span>
              </span>
              <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
