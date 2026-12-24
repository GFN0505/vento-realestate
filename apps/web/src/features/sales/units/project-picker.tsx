import { useQuery } from '@tanstack/react-query'
import { useSearch } from '@tanstack/react-router'
import { uuidParam } from '@vento/ui/lib/search-params'
import { Skeleton } from '@vento/ui/ui/skeleton'
import type { ReactNode } from 'react'
import { AvailabilityRows } from '../home/availability-rows'
import { salesHomeQuery } from './units-queries'
import { UnitsEmpty, UnitsError } from './units-states'

/**
 * Under All projects (plan question 12): each project's availability to pick from, which sets the
 * top bar's project. One project's blocks fit a phone; many don't.
 */
export function ProjectPicker({
  addAction,
  to = '/sales/units',
  onList,
}: {
  addAction: ReactNode
  to?: '/sales/units' | '/sales/price-lists'
  /** Units: every unit of every project, as a list (the toggle waits for a project). */
  onList?: () => void
}) {
  const entityId = useSearch({ from: '/_app/_shell', select: (s) => uuidParam(s.entity) })
  const query = useQuery(salesHomeQuery(entityId))
  const data = query.data
  if (query.isError && !data) {
    return <UnitsError onRetry={() => void query.refetch()} retrying={query.isFetching} />
  }
  if (!data) {
    return <Skeleton aria-hidden className="h-56 w-full rounded-[10px]" />
  }
  if (data.availability.length === 0) {
    return <UnitsEmpty filtered={false} action={addAction} />
  }
  return (
    <section aria-label="Projects" className="rounded-[10px] border bg-card px-4 py-1 sm:px-5">
      <AvailabilityRows rows={data.availability} to={to} />
      {data.more > 0 && (
        <p className="border-t py-3 text-[13px] text-muted-foreground">
          {data.more === 1 ? '1 more project' : `${data.more} more projects`}: pick one with the
          project filter at the top.
        </p>
      )}
      {onList && (
        <p className="border-t py-1">
          <button
            type="button"
            onClick={onList}
            className="inline-flex min-h-11 items-center rounded-sm font-semibold text-[13px] text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-8"
          >
            See every unit as a list
          </button>
        </p>
      )}
    </section>
  )
}
