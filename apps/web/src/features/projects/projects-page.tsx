import { useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { useMe } from '@vento/ui/account/use-me'
import { PageHeader } from '@vento/ui/components/page-header'
import { todayInLagos } from '@vento/ui/lib/format'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { TeamPagination } from '@vento/ui/team/pagination'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { useCurrentEntity } from '@/features/entity/use-current-entity'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { usePageTitle } from '@/features/shell/use-page-title'
import { canCreateProjects } from '@/lib/can-create-projects'
import { useOverlayHistory } from '@/lib/overlay-history'
import { PROJECTS_TITLE, projectsSummaryLine } from './project-words'
import { ProjectsCards } from './projects-cards'
import { isFiltered, nextSort, PROJECTS_PAGE_SIZE } from './projects-list-input'
import { projectsListQuery } from './projects-queries'
import type { ProjectsSearch } from './projects-search'
import { NewProjectButton, ProjectsEmpty, ProjectsError, ProjectsSkeleton } from './projects-states'
import { ProjectsTable } from './projects-table'
import { ProjectsToolbar } from './projects-toolbar'
import { LazyProjectSheet } from './sheet/project-sheet-lazy'
import { useStartingParcel } from './sheet/starting-parcel'

const route = getRouteApi('/_app/_shell/projects/')

/**
 * Projects (boards Projects, ProjectsMobile; list archetype): every project in the viewer's
 * companies, where it stands and what's next. Follows the company switcher (decision 0014).
 */
export function ProjectsPage() {
  usePageTitle(PROJECTS_TITLE, { module: 'projects' })
  const access = useEffectiveAccess()
  const phone = useMediaQuery(PHONE_QUERY)
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const entity = useCurrentEntity()
  const list = useQuery(projectsListQuery(search))
  const data = list.data
  const canCreate = canCreateProjects(access.permissions, useMe())
  const scoped = entity.entity && !entity.locked ? entity.entity : null
  const today = todayInLagos()

  const overlay = useOverlayHistory()
  const go = (patch: Partial<ProjectsSearch>, options?: { replace?: boolean }) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: options?.replace })
  const update = (patch: Partial<ProjectsSearch>, options?: { replace?: boolean }) =>
    void go(patch, options)
  const create = () => overlay.opened(go({ sheet: 'new' }))
  // A parcel's ⋯ Start a project: the sheet opens once the parcel is here (at once from its page).
  const start = useStartingParcel(search.sheet === 'new' ? search.parcel : undefined)

  return (
    <div className="flex flex-col gap-5 pb-20 md:pb-0">
      <PageHeader
        title={PROJECTS_TITLE}
        description={
          data ? (
            projectsSummaryLine(data.counts)
          ) : list.isError ? null : (
            <Skeleton aria-hidden className="inline-block h-3.5 w-52 align-middle" />
          )
        }
        actions={canCreate && <NewProjectButton onClick={create} />}
        className={canCreate ? '[&>div:last-child]:max-md:hidden' : undefined}
      />
      <ProjectsToolbar search={search} update={update} />
      {scoped && (
        <p className="-mt-1 flex flex-wrap items-center gap-x-2 text-[13px] text-muted-foreground">
          <span>
            Projects in <span className="font-medium text-foreground">{scoped.name}</span>
          </span>
          <button
            type="button"
            onClick={() => entity.select(null)}
            className="rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:py-2"
          >
            Show all companies
          </button>
        </p>
      )}
      <div
        aria-busy={list.isFetching || undefined}
        className={cn(
          'flex flex-col gap-4 transition-opacity duration-150',
          list.isPlaceholderData && list.isFetching && 'opacity-60',
        )}
      >
        {list.isError && !data ? (
          <ProjectsError onRetry={() => void list.refetch()} retrying={list.isFetching} />
        ) : !data ? (
          <ProjectsSkeleton phone={phone} />
        ) : data.items.length === 0 ? (
          <ProjectsEmpty
            filtered={isFiltered(search)}
            archivedOnly={search.filter === 'archived' && !search.q}
            companyName={scoped?.name ?? null}
            onClear={() => update({ q: undefined, filter: undefined, page: undefined })}
            onAllCompanies={() => entity.select(null)}
            onNew={canCreate ? create : null}
          />
        ) : phone ? (
          <ProjectsCards rows={data.items} today={today} />
        ) : (
          <ProjectsTable
            rows={data.items}
            search={search}
            today={today}
            onSort={(column) => update(nextSort(search, column), { replace: true })}
          />
        )}
        {data && (
          <TeamPagination
            page={search.page ?? 1}
            pageSize={PROJECTS_PAGE_SIZE}
            total={data.total}
            onPage={(page) => update({ page: page > 1 ? page : undefined })}
          />
        )}
      </div>
      {canCreate && phone && (
        <div className="fixed inset-x-0 bottom-(--tabbar-height) z-30 px-4 pb-2 md:hidden">
          <NewProjectButton onClick={create} className="w-full shadow-lg" />
        </div>
      )}
      <LazyProjectSheet
        open={canCreate && search.sheet === 'new' && start.ready}
        project={null}
        parcel={start.parcel}
        onClose={() =>
          overlay.close(() => update({ sheet: undefined, parcel: undefined }, { replace: true }))
        }
        onSaved={(project) =>
          // The new project opens on its plan; Back returns to the list, not the sheet.
          void navigate({
            to: '/projects/$projectId',
            params: { projectId: project.id },
            search: (prev) => ({ entity: prev.entity }),
            replace: true,
          })
        }
      />
    </div>
  )
}
