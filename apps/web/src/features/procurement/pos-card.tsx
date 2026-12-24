import { Link } from '@tanstack/react-router'
import type { PoRow } from '@vento/shared'
import { FilterChips } from '@vento/ui/components/filter-chips'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { naira } from '@/features/projects/costs/money-words'
import type { PoChip } from '@/features/projects/detail/project-search'
import { TeamPagination } from '@/features/team/team-pagination'
import { DeliverBy } from './deliver-by'
import { POS_PAGE_SIZE } from './procurement-queries'
import {
  deliverByCell,
  PO_CHIP_OPTIONS,
  poLinesSummary,
  poStatus,
  receivedText,
} from './procurement-words'

/**
 * Purchase orders (plan §9, Purchases tab): chips All, Waiting, Open, Received, Closed; rows
 * "PO-0007 · 2,000 bag cement" over "BUA Distributors Ltd · ₦21,070,000 · Deliver by 5 Dec ·
 * 1,200 of 2,000 bags" (Deliver by as the Purchase orders page reads it: amber, rose, or gone once
 * delivered) with
 * the status. A row opens the PO's page (preloaded on hover).
 */
export function PosCard({
  data,
  chip,
  page,
  today,
  onChip,
  onPage,
}: {
  data: { items: readonly PoRow[]; total: number }
  chip: PoChip | undefined
  page: number
  today: string
  onChip: (chip: PoChip | undefined) => void
  onPage: (page: number) => void
}) {
  return (
    <section aria-labelledby="pos-title" className="flex flex-col rounded-[10px] border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b px-4 py-3 sm:px-5">
        <h2 id="pos-title" className="font-heading font-semibold text-[15px]">
          Purchase orders
        </h2>
        <FilterChips
          label="Purchase orders"
          chips={PO_CHIP_OPTIONS}
          value={chip ?? 'all'}
          onChange={(v) => onChip(v === 'all' ? undefined : v)}
          className="-mx-1 max-w-full overflow-x-auto px-1"
        />
      </div>
      {data.items.length === 0 ? (
        <p className="px-4 py-4 text-[13px] text-muted-foreground sm:px-5">
          {chip ? 'No purchase orders here. Try All.' : 'No purchase orders on this project yet.'}
        </p>
      ) : (
        <ul className="flex flex-col divide-y">
          {data.items.map((po) => {
            const status = poStatus(po)
            const received = receivedText(po.received)
            return (
              <li key={po.id}>
                <Link
                  to="/purchase-orders/$poId"
                  params={{ poId: po.id }}
                  preload="intent"
                  className="flex min-h-14 items-center gap-x-3 gap-y-1.5 px-4 max-sm:flex-wrap py-2.5 outline-hidden transition-colors hover:bg-muted/50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-5"
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5 max-sm:basis-full">
                    <span className="line-clamp-2 font-medium text-[13px]">
                      <span className="font-semibold">{po.reference}</span> · {poLinesSummary(po)}
                    </span>
                    <span className="text-muted-foreground text-xs tabular-nums">
                      {po.vendor.name} · {naira(po.total)}
                      {/* The same Deliver by as the Purchase orders page (none once delivered). */}
                      {deliverByCell(po, today) && (
                        <>
                          {' · '}
                          <DeliverBy po={po} today={today} labelled />
                        </>
                      )}
                      {received && po.status !== 'draft' && ` · ${received}`}
                    </span>
                  </span>
                  <StatusBadge tone={status.tone} className="shrink-0">
                    {status.label}
                  </StatusBadge>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
      {data.total > POS_PAGE_SIZE && (
        <div className="border-t px-4 py-2.5 sm:px-5">
          <TeamPagination page={page} pageSize={POS_PAGE_SIZE} total={data.total} onPage={onPage} />
        </div>
      )}
    </section>
  )
}
