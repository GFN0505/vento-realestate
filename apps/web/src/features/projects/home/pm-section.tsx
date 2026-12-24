import { useQuery } from '@tanstack/react-query'
import { todayInLagos } from '@vento/ui/lib/format'
import { LandHomeError } from '@/features/land/home/land-home-error'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { HomeQueue, HomeQueueSkeleton } from '@/features/shell/home-queue'
import { canViewModule } from '@/features/shell/nav'
import { AddEntryLink } from '@/features/site-diary/feed/add-entry-link'
import { canViewDiary } from '@/features/site-diary/feed/diary-access'
import { can } from '@/lib/permissions'
import { projectsHomeQuery } from '../projects-queries'
import { MilestonesPanel, MilestonesSkeleton } from './milestones-panel'
import { PROJECTS_HOME_COPY, pmQueue } from './projects-home-words'
import { QueueRowLink } from './queue-link'
import { TodayPanel, TodaySkeleton } from './today-panel'
import { useHomeFilter } from './use-home-filter'

/**
 * The project manager's home work (boards HomePM, HomePMMobile): the queue (late and due
 * milestones, blocked parcels, with the site diary a missing diary and open issues, and with
 * purchasing requests, deliveries, rejected POs and expiring registrations) beside *Milestones
 * next 30 days* and *Today on site* (with purchasing, deliveries due). Follows the company and project filters, like
 * the tiles above it. Phones get a sticky **Add diary entry** for those who add entries.
 */
export function PmSection() {
  const { entityId, projectId } = useHomeFilter()
  const access = useEffectiveAccess()
  const home = useQuery(projectsHomeQuery('pm', entityId, projectId))
  const pm = home.data?.pm
  const today = todayInLagos()

  if (home.isError && !home.data) {
    return (
      <LandHomeError
        message={PROJECTS_HOME_COPY.loadError}
        onRetry={() => void home.refetch()}
        retrying={home.isFetching}
      />
    )
  }

  const canViewLand = canViewModule(access, 'land')
  const creates = can(access.permissions, 'projects', 'create')
  const { rows, total } = pm ? pmQueue(pm, today, canViewLand, creates) : { rows: [], total: 0 }
  const sticky = pm?.onSite != null && creates
  const deliveries = pm?.procurement?.deliveriesToday ?? []

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      {pm ? (
        <HomeQueue
          items={rows}
          aside={total > rows.length ? `${total} open` : undefined}
          renderLink={(row, props) => <QueueRowLink link={row.link} {...props} />}
        />
      ) : (
        <HomeQueueSkeleton />
      )}
      <div className="flex min-w-0 flex-col gap-5">
        {pm ? <MilestonesPanel items={pm.upcoming} today={today} /> : <MilestonesSkeleton />}
        {pm
          ? (pm.todayOnSite || deliveries.length > 0) && (
              <TodayPanel items={pm.todayOnSite} deliveries={deliveries} canReceive={creates} />
            )
          : canViewDiary(access) && <TodaySkeleton />}
      </div>
      {sticky && (
        <div className="fixed inset-x-0 bottom-(--tabbar-height) z-30 px-4 pb-2 md:hidden">
          <AddEntryLink className="h-11 w-full shadow-lg" />
        </div>
      )}
    </div>
  )
}
