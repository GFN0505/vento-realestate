import { Link } from '@tanstack/react-router'
import type { OverdueRow } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Checkbox } from '@vento/ui/ui/checkbox'
import { NotebookPenIcon, PhoneIcon } from 'lucide-react'
import { BuyerFacts, LastContact, OverdueAmount } from './overdue-cells'
import { OverdueRowMenu, telHref } from './overdue-row-menu'
import type { RowActions } from './overdue-table'
import { bucketBadge, OVERDUE_COPY, oldestText } from './overdue-words'

/**
 * Phones (plan §6): one card per buyer, the name and how late first, then the amount on its own
 * line, the unit and the last contact; **Call** (filled: the phone's main job here) and **Log
 * call** at the foot. Picking is a **Select** mode from the header (no long-press), which puts a
 * box with a 44 px target on each card. Nothing is cut off: long names and lines wrap.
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
  const { selection, onLogCall, onRemind, online } = actions
  return (
    <ul aria-label={OVERDUE_COPY.title} className="flex flex-col gap-2">
      {rows.map((row) => {
        const badge = bucketBadge(row.bucket)
        const picked = selection?.has(row.subscriptionId) ?? false
        return (
          <li
            key={row.subscriptionId}
            className={cn(
              'flex flex-col gap-3 rounded-xl border bg-card px-3.5 py-3',
              picked && 'border-selected-border',
            )}
          >
            <div className="flex items-start gap-1">
              {selecting && selection && (
                // A 44 px target around the 20 px box: the box's ::after fills this span.
                <span className="relative -my-1 -ml-2 flex size-11 shrink-0 items-center justify-center">
                  <Checkbox
                    aria-label={`Select ${row.buyer.name}`}
                    checked={picked}
                    disabled={!picked && selection.full}
                    onCheckedChange={() => selection.toggle(row)}
                    className="size-5 after:absolute after:inset-0"
                  />
                </span>
              )}
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex items-start justify-between gap-2">
                  <Link
                    to="/sales/subscriptions/{-$subscriptionId}"
                    params={{ subscriptionId: row.subscriptionId }}
                    search={(prev) => ({ entity: prev.entity, project: prev.project })}
                    preload="intent"
                    className="-my-1 flex min-w-0 items-center break-words rounded-sm font-semibold text-base outline-hidden underline-offset-4 hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11"
                  >
                    {row.buyer.name}
                  </Link>
                  <span className="shrink-0">
                    <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                  </span>
                </div>
                <BuyerFacts row={row} />
                <span className="mt-1 text-[15px]">
                  <OverdueAmount row={row} />
                </span>
                <span className="text-muted-foreground text-xs">
                  {row.unit.number} · {row.project.name} · since {oldestText(row)}
                </span>
                <LastContact row={row} />
              </div>
            </div>
            <div className="flex items-center gap-2">
              {row.buyer.phone && (
                <Button asChild className="h-11 flex-1">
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
                  <NotebookPenIcon aria-hidden />
                  {OVERDUE_COPY.logCall}
                </Button>
              )}
              <OverdueRowMenu row={row} onRemind={onRemind} />
            </div>
          </li>
        )
      })}
    </ul>
  )
}
