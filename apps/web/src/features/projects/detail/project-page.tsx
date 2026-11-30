import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { ArrowLeftIcon } from 'lucide-react'
import { usePageTitle } from '@/features/shell/use-page-title'
import { PROJECTS_TITLE } from '../project-words'
import { projectQuery } from '../projects-queries'
import { LazyProjectSheet } from '../sheet/project-sheet-lazy'
import { LazyDetailSheets } from './detail-sheets-lazy'
import { LoadedProject } from './loaded-project'
import { ProjectLoadError, ProjectSkeleton } from './project-states'
import { useProjectAddress } from './use-project-address'

const route = getRouteApi('/_app/_shell/projects/$projectId')

/**
 * A project (boards ProjectDetail, ProjectDetailMobile; detail archetype): header with status,
 * schedule and facts, banners from Land, the plan and milestones, its parcels, and the activity
 * beside them (a tab below 1024 px). Every sheet is in the address, so Back closes it.
 */
export function ProjectPage() {
  const { projectId } = route.useParams()
  const search = route.useSearch()
  const address = useProjectAddress()
  const query = useQuery(projectQuery(projectId))
  const project = query.data
  usePageTitle(project?.name ?? 'Project', { module: 'projects', recent: project !== undefined })
  const writable = project !== undefined && project.readOnly === null && project.can.edit
  const sheet = search.sheet === 'edit' ? undefined : search.sheet

  return (
    <div className="flex flex-col gap-5 pb-24 md:pb-0">
      <Link
        to="/projects"
        search={(prev) => ({ entity: (prev as { entity?: string }).entity })}
        preload="intent"
        className="inline-flex w-fit items-center gap-1 rounded-sm font-semibold text-[13px] text-muted-foreground outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11"
      >
        <ArrowLeftIcon aria-hidden className="size-4" />
        {PROJECTS_TITLE}
      </Link>
      {query.isError && !project ? (
        <ProjectLoadError
          error={query.error}
          retrying={query.isFetching}
          onRetry={() => void query.refetch()}
        />
      ) : !project ? (
        <ProjectSkeleton />
      ) : (
        <LoadedProject project={project} search={search} address={address} />
      )}
      <LazyProjectSheet
        open={search.sheet === 'edit' && project !== undefined}
        project={project ?? null}
        onClose={address.closeSheet}
      />
      {project && (
        <LazyDetailSheets
          project={project}
          sheet={writable ? sheet : undefined}
          milestoneId={search.milestone}
          onClose={address.closeSheet}
        />
      )}
    </div>
  )
}
