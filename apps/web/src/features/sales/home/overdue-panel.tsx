import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { OverdueBucket } from '@vento/shared'
import { StatusBadge, type StatusTone } from '@vento/ui/components/status-badge'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { useHomeFilter } from '@/features/projects/home/use-home-filter'
import { HomePanel, HomePanelNote } from '@/features/shell/home-panel'
import { salesHomeQuery } from '../units/units-queries'
import { amountText, OVERDUE_PANEL_COPY, overduePanelMeta } from './sales-home-words'

const link =
  'rounded-sm font-semibold text-link outline-hidden underline-offset-4 hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-flex max-md:min-h-11 max-md:items-center'

/** Spelt out (overdue-words.ts is the list's chunk): under 31 days amber, from 31 days rose. */
const bucket = (b: OverdueBucket): { tone: StatusTone; label: string } => ({
  tone: b === '1-30' ? 'amber' : 'rose',
  label: b === '90+' ? '90+ days' : `${b.replace('-', '–')} days`,
})

/**
 * *Overdue buyers* (Sales home panel, slice 7 plan §6): the five longest overdue, each opening the
 * sale, and **See all** to the list. From `sales.home`, so no read of its own.
 */
export function OverduePanel() {
  const { entityId, projectId } = useHomeFilter()
  const home = useQuery(salesHomeQuery(entityId, projectId))
  const data = home.data
  const total = data?.overdue.sales ?? 0
  return (
    <HomePanel
      title={OVERDUE_PANEL_COPY.title}
      flush={Boolean(data && data.overduePanel.length > 0)}
      aside={
        total > 0 ? (
          <Link
            to="/sales/overdue"
            search={(prev) => ({ entity: prev.entity, project: prev.project })}
            preload="intent"
            aria-label={OVERDUE_PANEL_COPY.open(total)}
            className={link}
          >
            {OVERDUE_PANEL_COPY.seeAll(total)}
          </Link>
        ) : undefined
      }
    >
      {home.isError && !data ? (
        <div className="flex flex-col items-start gap-2">
          <p role="alert" className="text-[13px] text-muted-foreground">
            {OVERDUE_PANEL_COPY.loadError}
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void home.refetch()}
            disabled={home.isFetching}
            className="max-md:h-11"
          >
            Try again
          </Button>
        </div>
      ) : !data ? (
        <div aria-hidden className="flex flex-col gap-4 py-1">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center justify-between gap-4">
              <div className="flex flex-col gap-2">
                <Skeleton className="h-3.5 w-36" />
                <Skeleton className="h-3 w-48" />
              </div>
              <Skeleton className="h-3.5 w-24" />
            </div>
          ))}
        </div>
      ) : data.overduePanel.length === 0 ? (
        <HomePanelNote>{OVERDUE_PANEL_COPY.empty}</HomePanelNote>
      ) : (
        <ul className="divide-y">
          {data.overduePanel.map((row) => {
            const b = bucket(row.bucket)
            return (
              <li key={row.subscriptionId} className="relative">
                <Link
                  to="/sales/subscriptions/{-$subscriptionId}"
                  params={{ subscriptionId: row.subscriptionId }}
                  search={(prev) => ({ entity: prev.entity, project: prev.project })}
                  preload="intent"
                  className="flex min-h-14 items-center justify-between gap-3 px-4 py-3 outline-hidden transition-colors hover:bg-muted/50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-5"
                >
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate font-semibold text-[13px]">{row.buyerName}</span>
                    <span className="truncate text-muted-foreground text-xs">
                      {overduePanelMeta(row)}
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1">
                    <span className="font-medium text-[13px] tabular-nums">
                      {amountText(row.amount, row.currency)}
                    </span>
                    <StatusBadge tone={b.tone}>{b.label}</StatusBadge>
                  </span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </HomePanel>
  )
}
