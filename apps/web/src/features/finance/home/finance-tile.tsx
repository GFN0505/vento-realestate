import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { FinanceHome } from '@vento/shared'
import type { ReactNode } from 'react'
import { StatCard } from '@/components/stat-card'
import { Skeleton } from '@/components/ui/skeleton'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { useHomeFilter } from '@/features/projects/home/use-home-filter'
import { overdueTileWords } from '@/features/sales/home/sales-home-words'
import { tileLink, tileLinkText } from '@/features/sales/home/sales-tile-shell'
import type { LiveKpi } from '@/features/shell/home-kpis'
import { can } from '@/lib/permissions'
import { financeHomeQuery } from './finance-home-queries'
import { collectedTileWords } from './finance-home-words'

type Props = { label: string; icon: ReactNode }

/**
 * Home's live Finance numbers (Sales slice 7): *Overdue* on the Finance home, the same figures as
 * Overdue buyers (it opens Finance's Buyers who owe on *Overdue*, Finance slice 1), and the MD's *Collected this month*
 * (it opens Receipts). One read for both; Home's filter applies.
 */
export function FinanceTile({ live, ...props }: Props & { live: LiveKpi }) {
  const perms = useEffectiveAccess().permissions
  return (
    <FinanceTileShell {...props}>
      {(home) => {
        if (live === 'finance_collected') {
          const words = collectedTileWords(home.collected)
          return (
            <Link
              to="/finance/receipts/{-$receiptId}"
              params={{ receiptId: undefined }}
              search={(prev) => ({ entity: prev.entity, project: prev.project })}
              preload="intent"
              className={tileLink}
            >
              <StatCard
                {...props}
                value={words.value}
                detail={words.detail}
                className="w-full group-hover:border-input-hover"
              />
            </Link>
          )
        }
        const words = overdueTileWords(home.overdue)
        const card = (
          <StatCard
            {...props}
            value={words.value}
            detail={words.detail}
            className="w-full group-hover:border-input-hover"
          />
        )
        // The Finance home's Overdue opens Finance's own page (owner, 23 Dec 2026, Q3), on its
        // Overdue chip so the page's figure is the tile's.
        if (can(perms, 'finance', 'view')) {
          return (
            <Link
              to="/finance/buyers-who-owe"
              search={(prev) => ({ entity: prev.entity, project: prev.project, show: 'overdue' })}
              preload="intent"
              className={tileLink}
            >
              {card}
            </Link>
          )
        }
        if (!can(perms, 'sales', 'view')) return card
        return (
          <Link
            to="/sales/overdue"
            search={(prev) => ({ entity: prev.entity, project: prev.project })}
            preload="intent"
            className={tileLink}
          >
            {card}
          </Link>
        )
      }}
    </FinanceTileShell>
  )
}

/** While it loads, a skeleton in the tile's shape; on a failure **Try again** in the detail. */
function FinanceTileShell({
  label,
  icon,
  children,
}: Props & { children: (home: FinanceHome) => ReactNode }) {
  const { entityId, projectId } = useHomeFilter()
  const home = useQuery(financeHomeQuery(entityId, projectId))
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
