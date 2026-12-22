import { Link } from '@tanstack/react-router'
import type { ProjectsHome } from '@vento/shared'
import { TruckIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import { HomePanel, HomePanelNote } from '@/features/shell/home-panel'
import { deliveryText } from './procurement-home-words'
import { PROJECTS_HOME_COPY, todayDelayText } from './projects-home-words'

type Today = NonNullable<NonNullable<ProjectsHome['pm']>['todayOnSite']>
type Deliveries = NonNullable<NonNullable<ProjectsHome['pm']>['procurement']>['deliveriesToday']

const time = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'Africa/Lagos',
})

const viewAll =
  'rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-block max-md:py-2'

/**
 * *Today on site* (spec "Role homes", PM panel; board HomePM's second panel): today's diary
 * entries, newest first, up to 8: the time written on the phone (as the feed shows it), author,
 * project and area, workers and any delay. Each
 * opens its entry on the Site diary page. With purchasing, deliveries due today (or overdue and
 * still open) follow the entries, each opening Receive goods on its PO for those who may
 * receive, else the PO. Without the site diary (`items` null) only the deliveries show.
 */
export function TodayPanel({
  items,
  deliveries = [],
  canReceive = false,
}: {
  items: Today | null
  deliveries?: Deliveries
  canReceive?: boolean
}) {
  return (
    <HomePanel
      title={PROJECTS_HOME_COPY.todayTitle}
      flush
      aside={
        items && (
          <Link to="/diary" preload="intent" className={viewAll}>
            {PROJECTS_HOME_COPY.viewDiary}
          </Link>
        )
      }
    >
      {items === null ? null : items.length === 0 ? (
        <div className="px-4 py-4 sm:px-5">
          <HomePanelNote>{PROJECTS_HOME_COPY.todayEmpty}</HomePanelNote>
        </div>
      ) : (
        <ul className="divide-y">
          {items.map((e) => (
            <li key={e.entryId}>
              <Link
                to="/diary"
                search={{ entry: e.entryId }}
                preload="intent"
                className="flex min-h-[52px] items-center gap-3 px-4 py-2.5 outline-hidden transition-colors hover:bg-muted/50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-5"
              >
                <span className="w-10 shrink-0 font-medium text-muted-foreground text-xs tabular-nums">
                  {time.format(new Date(e.savedOnDeviceAt))}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium text-[13px]">
                    {e.authorName} · {e.area?.name ?? 'Site-wide'}
                  </span>
                  {/* The project name gives way first; the delay always reads whole. */}
                  <span className="flex min-w-0 gap-1 text-muted-foreground text-xs">
                    <span className="truncate">{e.project.name}</span>
                    {e.delay && (
                      <span className="shrink-0 whitespace-nowrap font-semibold text-status-amber-fg">
                        · {todayDelayText(e.delay)}
                      </span>
                    )}
                  </span>
                </span>
                <span className="shrink-0 font-medium text-xs tabular-nums">
                  {e.workers.toLocaleString('en-NG')}
                  <span className="sr-only"> workers</span>
                  <span aria-hidden className="text-muted-foreground">
                    {' '}
                    on site
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {deliveries.length > 0 && (
        <ul aria-label="Deliveries due" className="divide-y border-t">
          {deliveries.map((d) => (
            <li key={d.poId}>
              <DeliveryLink poId={d.poId} receive={canReceive} className={deliveryRow}>
                <span className="flex w-10 shrink-0 justify-center">
                  <TruckIcon aria-hidden className="size-4 text-muted-foreground" />
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="font-medium text-[13px] max-md:line-clamp-2 md:truncate">
                    {deliveryText(d)}
                  </span>
                  <span className="truncate text-muted-foreground text-xs">{d.project.name}</span>
                </span>
                {canReceive && (
                  <span className="shrink-0 font-semibold text-link text-xs">Receive goods</span>
                )}
              </DeliveryLink>
            </li>
          ))}
        </ul>
      )}
    </HomePanel>
  )
}

const deliveryRow =
  'flex min-h-[52px] items-center gap-3 px-4 py-2.5 outline-hidden transition-colors hover:bg-muted/50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-5'

/** A delivery opens Receive goods on its PO for those who may receive, else the PO. */
function DeliveryLink({
  poId,
  receive,
  ...props
}: {
  poId: string
  receive: boolean
  className: string
  children: ReactNode
}) {
  return receive ? (
    <Link to="/goods/new" search={{ po: poId }} {...props} />
  ) : (
    <Link to="/purchase-orders/$poId" params={{ poId }} preload="intent" {...props} />
  )
}

export function TodaySkeleton() {
  return (
    <HomePanel title={PROJECTS_HOME_COPY.todayTitle}>
      <div aria-hidden className="flex flex-col gap-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex items-center gap-3">
            <Skeleton className="h-3 w-9" />
            <div className="flex flex-1 flex-col gap-1.5">
              <Skeleton className="h-3.5 w-40" />
              <Skeleton className="h-3 w-28" />
            </div>
            <Skeleton className="h-3 w-10" />
          </div>
        ))}
      </div>
    </HomePanel>
  )
}
