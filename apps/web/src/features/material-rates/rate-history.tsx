import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { RATE_SOURCE_LABELS, type RateRow } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { formatDate } from '@vento/ui/lib/format'
import { cn } from '@vento/ui/lib/utils'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { useRef, useState } from 'react'
import { TeamPagination } from '@/features/team/team-pagination'
import { restoreRate } from './material-changes'
import { HISTORY_PAGE_SIZE, rateHistoryQuery } from './rates-queries'
import { naira } from './rates-words'
import { WithdrawDialog } from './withdraw-dialog'

const link =
  'inline-flex items-center justify-center rounded-sm font-semibold text-link text-sm outline-hidden underline-offset-4 hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11 max-md:min-w-11'

/**
 * *Price history* (board MaterialRates): newest first, each rate's date, supplier, price and
 * where it came from; withdrawn ones struck through with the reason. **Withdraw** and
 * **Restore** for people who may change shared rates (decision B).
 */
export function RateHistory({ materialId, canChange }: { materialId: string; canChange: boolean }) {
  const queryClient = useQueryClient()
  const [page, setPage] = useState(1)
  const [withdrawing, setWithdrawing] = useState<RateRow | null>(null)
  const opener = useRef<HTMLElement | null>(null)
  const query = useQuery(rateHistoryQuery(materialId, page))
  const data = query.data

  return (
    <section aria-label="Price history" className="flex flex-col gap-2">
      <h3 className="font-heading font-semibold text-base">Price history</h3>
      {!data ? (
        query.isError ? (
          <p role="alert" className="text-sm text-muted-foreground">
            Price history couldn't load.{' '}
            <button type="button" className={link} onClick={() => void query.refetch()}>
              Try again
            </button>
          </p>
        ) : (
          <div aria-hidden className="flex flex-col gap-2">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        )
      ) : data.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No prices yet.</p>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border">
          {data.items.map((r) => (
            <li key={r.id} className="flex items-start gap-3 px-3 py-2.5 text-sm">
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <span className="tabular-nums">{formatDate(r.rateOn)}</span>
                  <span className="flex items-center gap-2">
                    {r.withdrawn && <StatusBadge tone="slate">Withdrawn</StatusBadge>}
                    <span
                      className={cn(
                        'font-semibold tabular-nums',
                        r.withdrawn && 'text-muted-foreground line-through',
                      )}
                    >
                      {naira(r.rate)}
                    </span>
                  </span>
                </span>
                <span className="text-muted-foreground text-xs">
                  {/* A rate a PO added links to that PO (slice 4 PR 5): "PO-0007 · BUA". */}
                  {r.purchaseOrder && (
                    <>
                      <Link
                        to="/purchase-orders/$poId"
                        params={{ poId: r.purchaseOrder.id }}
                        preload="intent"
                        className="font-semibold text-link underline-offset-4 hover:underline max-md:inline-block max-md:py-2"
                      >
                        {r.purchaseOrder.reference}
                      </Link>
                      {' · '}
                    </>
                  )}
                  {[
                    r.supplierName ?? RATE_SOURCE_LABELS[r.source],
                    !r.purchaseOrder && r.supplierName && RATE_SOURCE_LABELS[r.source],
                    r.enteredBy.name,
                    r.note,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
                {r.withdrawn && (
                  <span className="text-muted-foreground text-xs">
                    Withdrawn by {r.withdrawn.byName}: {r.withdrawn.reason}
                  </span>
                )}
              </span>
              {canChange && r.source !== 'po' && (
                <button
                  type="button"
                  className={cn(link, 'shrink-0')}
                  aria-label={`${r.withdrawn ? 'Restore' : 'Withdraw'} ${naira(r.rate)} of ${formatDate(r.rateOn)}`}
                  onClick={(event) => {
                    if (r.withdrawn) return void restoreRate(queryClient, r.id)
                    opener.current = event.currentTarget
                    setWithdrawing(r)
                  }}
                >
                  {r.withdrawn ? 'Restore' : 'Withdraw'}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {data && (
        <TeamPagination
          page={page}
          pageSize={HISTORY_PAGE_SIZE}
          total={data.total}
          onPage={setPage}
        />
      )}
      <WithdrawDialog rate={withdrawing} onDone={() => setWithdrawing(null)} returnFocus={opener} />
    </section>
  )
}
