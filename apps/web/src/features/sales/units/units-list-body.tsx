import type { UseQueryResult } from '@tanstack/react-query'
import type { UnitList, UnitListSort } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { LoaderCircleIcon } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { TeamPagination } from '@/features/team/team-pagination'
import { type Selection, UnitsCards, UnitsTable } from './units-list'
import { UNITS_LIST_PAGE_SIZE } from './units-queries'
import type { UnitsSearch } from './units-search'
import { ListSkeleton, UnitsEmpty, UnitsError } from './units-states'
import { useRelease } from './use-release'
import type { UnitsAddress } from './use-units-address'

type Props = {
  search: UnitsSearch
  address: UnitsAddress
  query: UseQueryResult<UnitList>
  showProject: boolean
  canEdit: boolean
  addAction: ReactNode
}

/** Picked rows, cleared when the page or the filters change. */
function useSelection(rows: UnitList['items'] | undefined): Selection & { clear: () => void } {
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set())
  // A new page or filter starts with nothing picked (reset while rendering, not in an effect).
  const [shown, setShown] = useState(rows)
  if (shown !== rows) {
    setShown(rows)
    setIds(new Set())
  }
  return {
    ids,
    toggle: (id) =>
      setIds((prev) => {
        const next = new Set(prev)
        if (!next.delete(id)) next.add(id)
        return next
      }),
    all: (on) => setIds(on ? new Set(rows?.map((r) => r.id)) : new Set()),
    clear: () => setIds(new Set()),
  }
}

/**
 * The List view: units across the viewer's projects (or the chosen one), 50 a page, sorted in the
 * address. With Sales edit, picked units are released or held back together.
 */
export function UnitsListBody({ search, address, query, showProject, canEdit, addAction }: Props) {
  const phone = useMediaQuery(PHONE_QUERY)
  const online = useOnline()
  const release = useRelease()
  const data = query.data
  const selection = useSelection(data?.items)
  const filtered = Boolean(search.type || search.status || search.q)
  const picked = data?.items.filter((r) => selection.ids.has(r.id)) ?? []
  const sort: UnitListSort = search.sort ?? 'number'
  const onSort = (next: UnitListSort) =>
    address.filter({
      sort: next === 'number' ? undefined : next,
      dir: next === sort && search.dir !== 'desc' ? 'desc' : undefined,
    })
  const act = (released: boolean) =>
    void release.run(picked, released).then((out) => out && selection.clear())

  if (query.isError && !data) {
    return <UnitsError onRetry={() => void query.refetch()} retrying={query.isFetching} />
  }
  if (!data) return <ListSkeleton />
  if (data.items.length === 0) {
    return <UnitsEmpty filtered={filtered} onClear={address.clear} action={addAction} />
  }
  const props = {
    rows: data.items,
    showProject,
    sort,
    dir: search.dir ?? 'asc',
    onSort,
    onOpen: address.openUnit,
    selection: canEdit ? selection : undefined,
  } as const
  return (
    <div
      aria-busy={query.isFetching || undefined}
      className={cn(
        'flex flex-col gap-4',
        query.isPlaceholderData && query.isFetching && 'opacity-60',
      )}
    >
      {picked.length > 0 && (
        <div
          role="toolbar"
          aria-label="Picked units"
          className="flex flex-wrap items-center gap-2 rounded-[10px] border border-selected-border bg-selected px-4 py-2 text-[13px] text-selected-foreground"
        >
          <span className="mr-auto font-semibold" aria-live="polite">
            {picked.length} picked
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={release.pending || !online}
            onClick={() => act(false)}
            className="max-md:h-11"
          >
            Hold back
          </Button>
          <Button
            size="sm"
            disabled={release.pending || !online}
            onClick={() => act(true)}
            className="max-md:h-11"
          >
            {release.pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
            Release
          </Button>
        </div>
      )}
      {phone ? <UnitsCards {...props} /> : <UnitsTable {...props} />}
      <TeamPagination
        page={search.page ?? 1}
        pageSize={UNITS_LIST_PAGE_SIZE}
        total={data.total}
        onPage={address.page}
      />
    </div>
  )
}
