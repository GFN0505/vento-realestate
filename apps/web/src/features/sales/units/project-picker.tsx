import { useQuery } from '@tanstack/react-query'
import { useSearch } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import { uuidParam } from '@/lib/search-params'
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
}: {
  addAction: ReactNode
  to?: '/sales/units' | '/sales/price-lists'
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
    return <UnitsEmpty filtered={false} onClear={() => {}} action={addAction} />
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
    </section>
  )
}
