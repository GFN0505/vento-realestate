import { Link } from '@tanstack/react-router'
import type { PoRow } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { ChevronRightIcon } from 'lucide-react'
import { naira } from '@/features/projects/costs/money-words'
import { DeliverBy } from './deliver-by'
import { deliverByCell, poLinesSummary, poStatus, receivedText } from './procurement-words'

/**
 * Phones: one card per PO, as the Purchases tab's rows read. "PO-0007 · 2,000 bag cement" and the
 * status; the project (with All projects) and vendor; the total and Deliver by; what has arrived.
 * A tap opens the PO.
 */
export function PosListCards({
  rows,
  today,
  showProject,
}: {
  rows: readonly PoRow[]
  today: string
  showProject: boolean
}) {
  return (
    <ul aria-label="Purchase orders" className="flex flex-col gap-2">
      {rows.map((po) => {
        const status = poStatus(po)
        const received = po.status === 'draft' ? null : receivedText(po.received)
        return (
          <li key={po.id}>
            <Link
              to="/purchase-orders/$poId"
              params={{ poId: po.id }}
              search={{ from: 'list' }}
              preload="intent"
              className="flex min-h-14 w-full items-center gap-3 rounded-xl border bg-card px-3.5 py-3 text-left outline-hidden transition-colors active:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex items-start justify-between gap-2">
                  <span className="line-clamp-2 min-w-0 font-medium text-[13px]">
                    <span className="font-semibold">{po.reference}</span> · {poLinesSummary(po)}
                  </span>
                  <StatusBadge tone={status.tone} className="shrink-0">
                    {status.label}
                  </StatusBadge>
                </span>
                <span className="truncate text-muted-foreground text-xs">
                  {showProject ? `${po.project.name} · ${po.vendor.name}` : po.vendor.name}
                </span>
                <span className="text-muted-foreground text-xs tabular-nums">
                  <span className="font-medium text-foreground">{naira(po.total)}</span>
                  {deliverByCell(po, today) && (
                    <>
                      {' · '}
                      <DeliverBy po={po} today={today} labelled />
                    </>
                  )}
                  {received && ` · ${received}`}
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
