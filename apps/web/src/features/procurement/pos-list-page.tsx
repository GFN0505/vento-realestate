import { useQuery } from '@tanstack/react-query'
import { FilterChips } from '@vento/ui/components/filter-chips'
import { PageHeader } from '@vento/ui/components/page-header'
import { SearchField } from '@vento/ui/components/search-field'
import { todayInLagos } from '@vento/ui/lib/format'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { useEffect } from 'react'
import { useCurrentEntity } from '@/features/entity/use-current-entity'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { CHIP_ROW } from '@/features/projects/costs/chip-row'
import { useCurrentProject } from '@/features/projects/filter/use-current-project'
import { usePageTitle } from '@/features/shell/use-page-title'
import { TeamPagination } from '@/features/team/team-pagination'
import { can } from '@/lib/permissions'
import { PosListCards } from './pos-list-cards'
import { rememberPosList } from './pos-list-return'
import { posListRoute } from './pos-list-route'
import type { PosListSearch } from './pos-list-search'
import { NewPoLink, PosListEmpty, PosListError, PosListSkeleton } from './pos-list-states'
import { PosTable } from './pos-table'
import {
  POS_LIST_PAGE_SIZE,
  posCountQuery,
  posListQuery,
  posPageInput,
} from './procurement-queries'
import { PO_CHIP_OPTIONS, POS_LIST_COPY, posPageLine } from './procurement-words'

/**
 * Purchase orders across the viewer's projects (owner, 7 Dec 2026; list archetype from the
 * Purchases tab and Vendors, no board). Follows the top bar's company and project; the chips are
 * the tab's. A row opens the PO; **New purchase order** for those who draft.
 */
export function PosListPage() {
  usePageTitle(POS_LIST_COPY.title, { module: 'projects' })
  const access = useEffectiveAccess()
  // As the tab and ⌘K: drafting needs Projects create (the route checked purchasing and view).
  const canDraft = can(access.permissions, 'projects', 'create')
  const phone = useMediaQuery(PHONE_QUERY)
  const search = posListRoute.useSearch()
  const navigate = posListRoute.useNavigate()
  const entity = useCurrentEntity()
  const projects = useCurrentProject()
  const input = posPageInput(search)
  const list = useQuery(posListQuery(input))
  const data = list.data
  const line = usePageLine({ projectId: input.projectId, entityId: input.entityId })
  // The project under each number only when the viewer has more than one in view.
  const showProject = !input.projectId && projects.options.length !== 1
  const today = todayInLagos()
  const scoped = entity.entity && !entity.locked ? entity.entity : null

  const go = (patch: Partial<PosListSearch>, replace = false) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace })
  const filtered = Boolean(search.status || search.q)
  // A page past the end (an old link): back to page 1, never "No purchase orders yet".
  const pastEnd = data !== undefined && data.items.length === 0 && data.total > 0
  // Nothing at all: the empty state's button is the one primary (as the Purchases tab).
  const empty = data !== undefined && data.total === 0 && !filtered
  const headerAction = canDraft && !empty
  // The PO page's "Purchase orders" link returns to the list as it's left now.
  useEffect(() => {
    rememberPosList({ status: search.status, q: search.q, page: search.page })
  }, [search.status, search.q, search.page])
  useEffect(() => {
    if (pastEnd && search.page)
      void navigate({ search: (prev) => ({ ...prev, page: undefined }), replace: true })
  }, [pastEnd, search.page, navigate])

  return (
    <div className={cn('flex flex-col gap-5', canDraft && 'pb-24 md:pb-0')}>
      <PageHeader
        title={POS_LIST_COPY.title}
        description={
          // Nothing under the title when there's nothing to count or the list failed to load.
          line.text ? (
            // Announced after a company or project change.
            <span aria-live="polite">{line.text}</span>
          ) : line.loading && !list.isError ? (
            <Skeleton aria-hidden className="inline-block h-3.5 w-32 align-middle" />
          ) : undefined
        }
        actions={headerAction && <NewPoLink />}
        // Phones: the sticky bar's button instead.
        className={headerAction ? '[&>div:last-child]:max-md:hidden' : undefined}
      />
      {scoped && (
        <p className="-mt-1 flex flex-wrap items-center gap-x-2 text-[13px] text-muted-foreground">
          <span>
            Purchase orders in <span className="font-medium text-foreground">{scoped.name}</span>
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
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:gap-3">
        <SearchField
          id="pos-search"
          value={search.q}
          onSearch={(q) => void go({ q, page: undefined }, true)}
          label={POS_LIST_COPY.search}
          placeholder={POS_LIST_COPY.search}
          className="shrink-0 md:w-72"
        />
        <FilterChips
          label="Status"
          chips={PO_CHIP_OPTIONS}
          value={search.status ?? 'all'}
          onChange={(v) => void go({ status: v === 'all' ? undefined : v, page: undefined }, true)}
          className={CHIP_ROW}
        />
      </div>
      <div
        aria-busy={list.isFetching || undefined}
        className={cn(
          'flex flex-col gap-4 transition-opacity duration-150 motion-reduce:transition-none',
          list.isPlaceholderData && list.isFetching && 'opacity-60',
        )}
      >
        {list.isError && !data ? (
          <PosListError onRetry={() => void list.refetch()} retrying={list.isFetching} />
        ) : !data || pastEnd ? (
          <PosListSkeleton phone={phone} />
        ) : data.items.length === 0 ? (
          <PosListEmpty
            filtered={filtered}
            project={input.projectId !== undefined}
            onClear={() => void go({ status: undefined, q: undefined, page: undefined }, true)}
            canDraft={canDraft}
          />
        ) : phone ? (
          <PosListCards rows={data.items} today={today} showProject={showProject} />
        ) : (
          <PosTable rows={data.items} today={today} showProject={showProject} />
        )}
        {data && (
          <TeamPagination
            page={search.page ?? 1}
            pageSize={POS_LIST_PAGE_SIZE}
            total={data.total}
            onPage={(page) => void go({ page: page > 1 ? page : undefined })}
          />
        )}
      </div>
      {canDraft && phone && (
        <div className="fixed inset-x-0 bottom-(--tabbar-height) z-30 border-t bg-background/95 px-4 py-2 md:hidden">
          <NewPoLink className="w-full shadow-lg" />
        </div>
      )}
    </div>
  )
}

/**
 * "7 purchase orders · 3 late" for the top bar's company and project, once both counts are in;
 * null with none at all (the empty state says so) or when a count failed.
 */
function usePageLine(scope: { projectId?: string; entityId?: string }) {
  const all = useQuery(posCountQuery(scope))
  const late = useQuery(posCountQuery(scope, true))
  const loading = all.isPending || late.isPending
  if (all.data === undefined || late.data === undefined || all.data === 0) {
    return { text: null, loading: loading && !all.isError && !late.isError }
  }
  return { text: posPageLine(all.data, late.data), loading: false }
}
