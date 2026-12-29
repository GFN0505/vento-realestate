import { Link } from '@tanstack/react-router'
import type { SpentTile } from '@vento/shared'
import { BanknoteIcon } from 'lucide-react'
import { OverviewTile, STRETCHED_LINK } from './overview-tile'
import { SPENT_COPY, spentByCompany, spentWords } from './spent-words'

const spentIcon = <BanknoteIcon className="size-4" strokeWidth={1.9} />

/** Spent this month (Finance slice 9): cash out on bills; it opens Bills on All, since part-paid bills aren't under Paid. */
export function SpentTileCard({ tile, companyRows }: { tile: SpentTile; companyRows: number }) {
  const words = spentWords(tile)
  return (
    <OverviewTile
      name={SPENT_COPY.name}
      icon={spentIcon}
      label={
        <Link
          to="/finance/bills/{-$billId}"
          params={{ billId: undefined }}
          search={(prev) => ({ entity: prev.entity, chip: 'all' })}
          preload="intent"
          className={STRETCHED_LINK}
        >
          {SPENT_COPY.name}
        </Link>
      }
      value={words.value}
      lines={words.lines}
      companies={spentByCompany(tile)}
      companyRows={companyRows}
    />
  )
}
