import { Link } from '@tanstack/react-router'
import type { TaxesDueTile } from '@vento/shared'
import { PercentIcon } from 'lucide-react'
import { OverviewTile, STRETCHED_LINK } from './overview-tile'
import { TAXES_DUE_COPY, taxesDueByCompany, taxesDueWords } from './taxes-due-words'

const taxesIcon = <PercentIcon className="size-4" strokeWidth={1.9} />

/** Taxes due next (Finance slice 10): WHT left to remit; it opens Taxes on the next month due. */
export function TaxesDueTileCard({
  tile,
  companyRows,
}: {
  tile: TaxesDueTile
  companyRows: number
}) {
  const words = taxesDueWords(tile)
  return (
    <OverviewTile
      name={TAXES_DUE_COPY.name}
      icon={taxesIcon}
      label={
        <Link
          to="/finance/taxes"
          search={(prev) => ({ entity: prev.entity, month: tile.next?.month })}
          preload="intent"
          className={STRETCHED_LINK}
        >
          {TAXES_DUE_COPY.name}
        </Link>
      }
      value={words.value}
      lines={words.lines}
      alerts={words.alerts}
      companies={taxesDueByCompany(tile)}
      companyRows={companyRows}
    />
  )
}
