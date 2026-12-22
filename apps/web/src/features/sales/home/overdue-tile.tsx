import { Link } from '@tanstack/react-router'
import { StatCard } from '@/components/stat-card'
import { overdueTileWords } from './sales-home-words'
import { type SalesTileProps, SalesTileShell, tileLink } from './sales-tile-shell'

/**
 * *Overdue* (Sales tile 4 and the MD's, slice 7): what's overdue in naira ("≈" with a foreign sale
 * at its own rate) and how many buyers; the tile opens Overdue buyers.
 */
export function OverdueTile(props: SalesTileProps) {
  return (
    <SalesTileShell {...props}>
      {({ overdue }) => {
        const words = overdueTileWords(overdue)
        return (
          <Link
            to="/sales/overdue"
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
      }}
    </SalesTileShell>
  )
}
