import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { StatCard } from '@/components/stat-card'
import { Skeleton } from '@/components/ui/skeleton'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { useHomeFilter } from '@/features/projects/home/use-home-filter'
import { can } from '@/lib/permissions'
import { cn } from '@/lib/utils'
import { salesHomeQuery } from '../units/units-queries'
import { availableValueLine, byProjectLine, SALES_HOME_COPY } from './sales-home-words'

const link =
  'relative z-10 rounded-sm font-semibold text-link outline-hidden underline-offset-4 hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:py-2'

const tileLink =
  'group flex rounded-xl outline-hidden transition-[transform,box-shadow] duration-200 ease-out hover:-translate-y-0.5 hover:shadow-lift focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring motion-reduce:transition-none motion-reduce:hover:translate-y-0'

/**
 * *Units available* (spec "Role homes", Sales tile 2): available units that can be sold today
 * (not blocked by the land) and their value at list prices, with the projects that have the most.
 * Opens Sales → Units.
 */
export function UnitsAvailableTile({ label, icon }: { label: string; icon: ReactNode }) {
  const { entityId, projectId } = useHomeFilter()
  const home = useQuery(salesHomeQuery(entityId, projectId))
  const canAdd = can(useEffectiveAccess().permissions, 'sales', 'create')
  const data = home.data

  if (!data) {
    return (
      <StatCard
        label={label}
        icon={icon}
        value={home.isError ? undefined : <Skeleton className="inline-block h-[0.8em] w-10" />}
        detail={
          home.isError ? (
            <button
              type="button"
              onClick={() => void home.refetch()}
              disabled={home.isFetching}
              className={link}
            >
              Couldn't load. Try again
            </button>
          ) : (
            <Skeleton className="h-3 w-32" />
          )
        }
      />
    )
  }

  const units = data.unitsAvailable
  const hasUnits = data.availability.length > 0
  if (!hasUnits) {
    return (
      <StatCard
        label={label}
        icon={icon}
        value="0"
        detail={
          canAdd ? (
            <Link to="/sales/units" search={{ sheet: 'add' }} className={link}>
              {SALES_HOME_COPY.addUnits}
            </Link>
          ) : (
            SALES_HOME_COPY.noUnits
          )
        }
      />
    )
  }

  return (
    <Link to="/sales/units" preload="intent" className={tileLink}>
      <StatCard
        label={label}
        icon={icon}
        value={
          <>
            {units.count.toLocaleString('en-NG')}
            <span className="sr-only">.</span>
          </>
        }
        detail={
          <span className="flex flex-col gap-0.5">
            <span>{availableValueLine(units)}</span>
            {units.byProject.length > 0 && (
              <span className={cn('truncate')} title={byProjectLine(units)}>
                {byProjectLine(units)}
              </span>
            )}
          </span>
        }
        className="w-full group-hover:border-input-hover"
      />
    </Link>
  )
}
