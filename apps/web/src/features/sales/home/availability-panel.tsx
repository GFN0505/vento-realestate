import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { useHomeFilter } from '@/features/projects/home/use-home-filter'
import { HomePanel, HomePanelNote } from '@/features/shell/home-panel'
import { can } from '@/lib/permissions'
import { salesHomeQuery } from '../units/units-queries'
import { AvailabilityRows } from './availability-rows'
import { SALES_HOME_COPY } from './sales-home-words'

const link =
  'rounded-sm font-semibold text-link outline-hidden underline-offset-4 hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-block max-md:py-2'

/**
 * *Availability* (spec "Role homes", Sales panel): each project's units as a bar of available,
 * reserved, sold, not released and blocked, up to eight; the rest are in Units.
 */
export function AvailabilityPanel() {
  const { entityId, projectId } = useHomeFilter()
  const home = useQuery(salesHomeQuery(entityId, projectId))
  const canAdd = can(useEffectiveAccess().permissions, 'sales', 'create')
  const data = home.data
  const more = data && data.more > 0

  return (
    <HomePanel
      title={SALES_HOME_COPY.availability}
      aside={
        more ? (
          <Link to="/sales/units" search={{ view: 'list' }} className={link}>
            {SALES_HOME_COPY.seeAll}
          </Link>
        ) : undefined
      }
    >
      {home.isError && !data ? (
        <div className="flex flex-col items-start gap-2">
          <p role="alert" className="text-[13px] text-muted-foreground">
            {SALES_HOME_COPY.loadError}
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void home.refetch()}
            disabled={home.isFetching}
            className="max-md:h-11"
          >
            Try again
          </Button>
        </div>
      ) : !data ? (
        <div aria-hidden className="flex flex-col gap-5 py-1">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex flex-col gap-2">
              <Skeleton className="h-3.5 w-48" />
              <Skeleton className="h-2 w-full rounded-full" />
            </div>
          ))}
        </div>
      ) : data.availability.length === 0 ? (
        <div className="flex flex-col items-start gap-2">
          <HomePanelNote>{SALES_HOME_COPY.empty}</HomePanelNote>
          {canAdd && (
            <Link to="/sales/units" search={{ sheet: 'add' }} className={link}>
              {SALES_HOME_COPY.addUnits}
            </Link>
          )}
        </div>
      ) : (
        <AvailabilityRows rows={data.availability} />
      )}
    </HomePanel>
  )
}
