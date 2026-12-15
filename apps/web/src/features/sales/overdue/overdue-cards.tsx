import { Link } from '@tanstack/react-router'
import type { OverdueRow } from '@vento/shared'
import { PhoneCallIcon, PhoneIcon } from 'lucide-react'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { cn } from '@/lib/utils'
import { OverdueRowMenu, telHref } from './overdue-row-menu'
import type { RowActions } from './overdue-table'
import { BuyerFacts } from './overdue-table'
import {
  bucketBadge,
  lastContactText,
  ngnBeside,
  OVERDUE_COPY,
  oldestText,
  overdueText,
} from './overdue-words'

/**
 * Phones (plan §6): one card per buyer with the amount first and the bucket chip, then the buyer,
 * unit and last contact; **Call** and **Log call** at the foot. Picking is a **Select** mode from
 * the header (no long-press), which puts a box on each card.
 */
export function OverdueCards({
  rows,
  actions,
  selecting,
}: {
  rows: readonly OverdueRow[]
  actions: RowActions
  selecting: boolean
}) {
  const { selection, onLogCall, online } = actions
  return (
    <ul aria-label={OVERDUE_COPY.title} className="flex flex-col gap-2">
      {rows.map((row) => {
        const badge = bucketBadge(row.bucket)
        const picked = selection?.has(row.subscriptionId) ?? false
        const beside = ngnBeside(row)
        return (
          <li
            key={row.subscriptionId}
            className={cn(
              'flex flex-col gap-3 rounded-xl border bg-card px-3.5 py-3',
              picked && 'border-selected-border bg-selected',
            )}
          >
            <div className="flex items-start gap-3">
              {selecting && selection && (
                <Checkbox
                  aria-label={`Select ${row.buyer.name}`}
                  checked={picked}
                  disabled={!picked && selection.full}
                  onCheckedChange={() => selection.toggle(row)}
                  className="mt-1 size-5"
                />
              )}
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex items-start justify-between gap-2">
                  <span className="flex min-w-0 flex-col">
                    <span className="font-heading font-semibold text-base tabular-nums">
                      {overdueText(row)}
                    </span>
                    {beside && (
                      <span className="text-muted-foreground text-xs tabular-nums">{beside}</span>
                    )}
                  </span>
                  <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                </div>
                <Link
                  to="/sales/subscriptions/{-$subscriptionId}"
                  params={{ subscriptionId: row.subscriptionId }}
                  search={(prev) => ({ entity: prev.entity, project: prev.project })}
                  preload="intent"
                  className="w-fit rounded-sm font-semibold text-sm outline-hidden underline-offset-4 hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
                >
                  {row.buyer.name}
                </Link>
                <BuyerFacts row={row} />
                <span className="text-muted-foreground text-xs">
                  {row.unit.number} · {row.project.name} · since {oldestText(row)}
                </span>
                <span className="text-[13px]">{lastContactText(row)}</span>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {row.buyer.phone && (
                <Button asChild variant="outline" className="h-11 flex-1">
                  <a href={telHref(row.buyer.phone)} aria-label={`Call ${row.buyer.name}`}>
                    <PhoneIcon aria-hidden />
                    Call
                  </a>
                </Button>
              )}
              {onLogCall && (
                <Button
                  variant="outline"
                  disabled={!online}
                  onClick={() => onLogCall(row)}
                  aria-label={`Log call with ${row.buyer.name}`}
                  className="h-11 flex-1"
                >
                  <PhoneCallIcon aria-hidden />
                  {OVERDUE_COPY.logCall}
                </Button>
              )}
              <OverdueRowMenu row={row} phone />
            </div>
          </li>
        )
      })}
    </ul>
  )
}
