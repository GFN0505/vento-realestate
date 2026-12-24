import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { LandHome } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { Skeleton } from '@vento/ui/ui/skeleton'
import type { ReactNode } from 'react'
import { StatCard } from '@/components/stat-card'
import { landHomeQuery } from '@/features/land/parcels-queries'
import type { ParcelsFilter } from '@/features/land/parcels-search'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'
import { CompanyBar } from './company-bar'
import { LAND_HOME_COPY } from './land-home-words'
import { useHomeEntityId } from './use-home-entity'

const link =
  'relative z-10 rounded-sm font-semibold text-link outline-hidden underline-offset-4 hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring'

export type TileProps = { label: string; icon: ReactNode }

type Figure = {
  count: number
  detail: ReactNode
  byEntity: LandHome['titlesInProgress']['byEntity']
  /** The list's filter the tile opens. */
  filter: ParcelsFilter
}

type Props = Omit<TileProps, 'label'> & {
  label: ReactNode
  figure: (home: LandHome) => Figure
}

/**
 * A Land & title number on Home, from `land.home`: loading and error in the tile's own shape,
 * "Add your first parcel" before any parcel, then the count, its line and, under *All
 * companies*, a bar per company. The whole tile opens the list on its filter.
 */
export function LandStatTile({ label, icon, figure }: Props) {
  const entityId = useHomeEntityId()
  const home = useQuery(landHomeQuery(entityId))
  const canAdd = can(useEffectiveAccess().permissions, 'land', 'create')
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
              className={cn(link, 'max-md:py-2')}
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

  if (!data.hasParcels) {
    return (
      <StatCard
        label={label}
        icon={icon}
        value="0"
        detail={
          canAdd ? (
            <Link to="/land" search={{ sheet: 'add' }} className={cn(link, 'max-md:py-2')}>
              {LAND_HOME_COPY.firstParcel}
            </Link>
          ) : (
            LAND_HOME_COPY.noParcels
          )
        }
      />
    )
  }

  const { count, detail, byEntity, filter } = figure(data)
  const showBar = !entityId && byEntity.length > 1
  return (
    <Link
      to="/land"
      search={{ filter }}
      preload="intent"
      className="group flex rounded-xl outline-hidden transition-[transform,box-shadow] duration-200 ease-out hover:-translate-y-0.5 hover:shadow-lift focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring motion-reduce:transition-none motion-reduce:hover:translate-y-0"
    >
      <StatCard
        label={label}
        icon={icon}
        value={
          <>
            {count}
            <span className="sr-only">.</span>
          </>
        }
        detail={detail}
        chart={showBar ? <CompanyBar rows={byEntity} /> : undefined}
        className="w-full group-hover:border-input-hover"
      />
    </Link>
  )
}
