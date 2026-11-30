import { useQuery } from '@tanstack/react-query'
import { LandHomeError } from '@/features/land/home/land-home-error'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { HomeQueue, HomeQueueSkeleton } from '@/features/shell/home-queue'
import { canViewModule } from '@/features/shell/nav'
import { todayInLagos } from '@/lib/format'
import { projectsHomeQuery } from '../projects-queries'
import { MilestonesPanel, MilestonesSkeleton } from './milestones-panel'
import { PROJECTS_HOME_COPY, projectQueueRow } from './projects-home-words'
import { QueueRowLink } from './queue-link'
import { useHomeFilter } from './use-home-filter'

/**
 * The project manager's home work (boards HomePM, HomePMMobile): the queue (late and due
 * milestones, blocked parcels) beside *Milestones next 30 days*. Follows the company and
 * project filters, like the tiles above it.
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
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      {pm ? (
        <HomeQueue
          items={pm.queue.items.map((item) => projectQueueRow(item, today, canViewLand))}
          aside={pm.queue.total > pm.queue.items.length ? `${pm.queue.total} open` : undefined}
          renderLink={(row, props) => <QueueRowLink link={row.link} {...props} />}
        />
      ) : (
        <HomeQueueSkeleton />
      )}
      {pm ? <MilestonesPanel items={pm.upcoming} today={today} /> : <MilestonesSkeleton />}
    </div>
  )
}
