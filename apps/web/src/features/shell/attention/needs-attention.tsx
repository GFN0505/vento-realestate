import { useQuery } from '@tanstack/react-query'
import { todayInLagos } from '@vento/ui/lib/format'
import { LandHomeError as HomeError } from '@/features/land/home/land-home-error'
import { landBlockersQuery } from '@/features/land/parcels-queries'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { QueueRowLink } from '@/features/projects/home/queue-link'
import { useHomeFilter } from '@/features/projects/home/use-home-filter'
import { projectsHomeQuery } from '@/features/projects/projects-queries'
import { HomeQueue, HomeQueueSkeleton } from '@/features/shell/home-queue'
import { canViewModule } from '@/features/shell/nav'
import { attentionRows } from './attention-sources'

const TITLE = 'Needs attention'

/**
 * The executive home's *Needs attention* (board ExecutiveHome): parcels whose sales are blocked
 * (Land & title) and milestones over 7 days late (Projects), one queue, oldest first. Items
 * leave when their record changes; nothing is ticked off. A source the organization doesn't
 * have, or the viewer can't see, is left out, so owners without Projects see Land's queue alone.
 */
export function HomeSection() {
  const access = useEffectiveAccess()
  const { entityId, projectId } = useHomeFilter()
  const withLand = canViewModule(access, 'land')
  const withProjects = canViewModule(access, 'projects')
  const land = useQuery({ ...landBlockersQuery(entityId), enabled: withLand && !projectId })
  const projects = useQuery({
    ...projectsHomeQuery('executive', entityId, projectId),
    enabled: withProjects,
  })
  const landReady = !withLand || Boolean(projectId) || land.data !== undefined
  const projectsReady = !withProjects || projects.data !== undefined
  const failed = (withLand && land.isError && !land.data) || (projects.isError && !projects.data)

  if (failed) {
    return (
      <HomeError
        message="Needs attention couldn't load. Check your connection and try again."
        retrying={land.isFetching || projects.isFetching}
        onRetry={() => {
          if (land.isError) void land.refetch()
          if (projects.isError) void projects.refetch()
        }}
      />
    )
  }
  if (!landReady || !projectsReady) {
    return <HomeQueueSkeleton rows={2} title={TITLE} aside={null} />
  }

  const attention = projects.data?.executive?.attention
  const rows = attentionRows({
    land: withLand && !projectId ? (land.data?.items ?? []) : null,
    projects: attention?.items ?? null,
    projectChosen: Boolean(projectId),
    canViewLand: withLand,
    today: todayInLagos(),
  })
  const total = (projectId ? 0 : (land.data?.total ?? 0)) + (attention?.total ?? 0)

  return (
    <HomeQueue
      title={TITLE}
      aside={total > 0 ? `${total} open` : null}
      empty="Nothing needs you right now."
      items={rows}
      renderLink={(row, props) => <QueueRowLink link={row.link} {...props} />}
    />
  )
}
