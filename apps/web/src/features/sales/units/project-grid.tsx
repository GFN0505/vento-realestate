import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { UnitGrid, UnitGridFilter } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { LockIcon, MapPinIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { canViewModule } from '@/features/shell/nav'
import { TeamPagination } from '@/features/team/team-pagination'
import { preloadUnitSheet } from '../unit/unit-sheet-lazy'
import { UnitGridView } from './unit-grid'
import { UnitLegend } from './unit-legend'
import { blockedBanner, needsParcelLine } from './unit-words'
import { gridQuery } from './units-queries'
import { GridSkeleton, UnitsEmpty, UnitsError } from './units-states'

const link =
  'rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-block max-md:py-2'

/** Land's block once per project (rose), and a project with no land linked (amber). */
export function GridBanners({ grid }: { grid: UnitGrid }) {
  const canViewLand = canViewModule(useEffectiveAccess(), 'land')
  const block = grid.block
  return (
    <>
      {block && (
        <div
          role="note"
          className="flex items-start gap-2.5 rounded-[10px] border border-status-rose-border bg-status-rose-bg px-4 py-3 text-[13px]"
        >
          <LockIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-status-rose-fg" />
          <p className="leading-snug">
            <span className="text-status-rose-fg">{blockedBanner(block, grid.project.name)}</span>
            {canViewLand && block.parcelId && (
              <>
                {' '}
                <Link to="/land/$parcelId" params={{ parcelId: block.parcelId }} className={link}>
                  View parcel
                </Link>
              </>
            )}
          </p>
        </div>
      )}
      {grid.needsParcel && (
        <div
          role="note"
          className="flex items-start gap-2.5 rounded-[10px] border border-status-amber-border bg-status-amber-bg px-4 py-3 text-[13px]"
        >
          <MapPinIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-status-amber-fg" />
          <p className="leading-snug">{needsParcelLine(grid.project.name)}</p>
        </div>
      )}
    </>
  )
}

type Props = {
  projectId: string
  page: number
  type: string | undefined
  status: UnitGridFilter | undefined
  selectedId: string | undefined
  onOpen: (id: string) => void
  onPage: (page: number) => void
  /** The empty state's one action (Add units), for those who can add. */
  addAction: ReactNode
  /** Unit types, for those who edit Sales. */
  onTypes?: () => void
}

/**
 * One project's units (board Sales): the land's banners, the legend with counts, the tiles by
 * block and, past 300 units, the next page. The Units page and the project's Units tab share it.
 */
export function ProjectGrid(p: Props) {
  const query = useQuery(gridQuery(p.projectId, p.page))
  const grid = query.data
  if (query.isError && !grid) {
    return <UnitsError onRetry={() => void query.refetch()} retrying={query.isFetching} />
  }
  if (!grid) return <GridSkeleton />
  if (grid.counts.total === 0) {
    return <UnitsEmpty filtered={false} action={p.addAction} />
  }
  return (
    <div
      aria-busy={query.isFetching || undefined}
      className={cn('flex flex-col gap-4', query.isPlaceholderData && 'opacity-60')}
    >
      {grid.project.readOnly && (
        <p
          role="status"
          className="rounded-[10px] border bg-muted/50 px-4 py-3 text-[13px] text-muted-foreground"
        >
          {grid.project.readOnly === 'archived'
            ? 'This project is archived. Its units can be read, not changed.'
            : "This project's company is archived. Its units can be read, not changed."}
        </p>
      )}
      <GridBanners grid={grid} />
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <UnitLegend counts={grid.counts} />
        {p.onTypes && (
          <button
            type="button"
            onClick={p.onTypes}
            className="inline-flex min-h-11 items-center rounded-sm font-semibold text-[13px] text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-8"
          >
            Unit types
          </button>
        )}
      </div>
      <UnitGridView
        grid={grid}
        type={p.type}
        status={p.status}
        selectedId={p.selectedId}
        onOpen={p.onOpen}
        onIntent={preloadUnitSheet}
      />
      <TeamPagination page={p.page} pageSize={grid.pageSize} total={grid.total} onPage={p.onPage} />
    </div>
  )
}
