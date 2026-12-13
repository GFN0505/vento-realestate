import { useQuery } from '@tanstack/react-query'
import type { SalesHome } from '@vento/shared'
import type { ReactNode } from 'react'
import { StatCard } from '@/components/stat-card'
import { Skeleton } from '@/components/ui/skeleton'
import { useHomeFilter } from '@/features/projects/home/use-home-filter'
import { salesHomeQuery } from '../units/units-queries'

export const tileLinkText =
  'relative z-10 rounded-sm font-semibold text-link outline-hidden underline-offset-4 hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:py-2'

export const tileLink =
  'group flex rounded-xl outline-hidden transition-[transform,box-shadow] duration-200 ease-out hover:-translate-y-0.5 hover:shadow-lift focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring motion-reduce:transition-none motion-reduce:hover:translate-y-0'

export type SalesTileProps = { label: string; icon: ReactNode }

/**
 * Sales home's one read for every tile (Home's filter applies); while it loads, a skeleton in the
 * tile's own shape, and on a failure **Try again** in place of the detail.
 */
export function SalesTileShell({
  label,
  icon,
  children,
}: SalesTileProps & { children: (data: SalesHome) => ReactNode }) {
  const { entityId, projectId } = useHomeFilter()
  const home = useQuery(salesHomeQuery(entityId, projectId))
  if (home.data) return children(home.data)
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
            className={tileLinkText}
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
