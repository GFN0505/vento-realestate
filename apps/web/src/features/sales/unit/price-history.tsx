import { Link } from '@tanstack/react-router'
import type { UnitDetail } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { formatDate } from '@vento/ui/lib/format'
import { formatNaira } from '@vento/ui/lib/format-more'
import { PHASE_TONE, phaseLabel } from '../prices/price-words'

/**
 * Price history (board UnitDetail, slice 1): every approved list of the project, newest date
 * first, with this unit's price on it and its phase. A signed price never changes.
 */
export function PriceHistory({ unit }: { unit: UnitDetail }) {
  return (
    <section
      aria-labelledby="price-history"
      className="flex flex-col gap-3 rounded-[10px] border bg-card p-4 sm:p-5"
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="price-history" className="font-heading font-semibold text-[15px]">
          Price history
        </h2>
        <Link
          to="/sales/price-lists"
          search={{ project: unit.project.id }}
          className="rounded-sm font-semibold text-link text-xs underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:py-2"
        >
          Price lists
        </Link>
      </div>
      {unit.priceHistory.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">No approved price list yet.</p>
      ) : (
        <ul className="flex flex-col">
          {unit.priceHistory.map((entry) => (
            <li
              key={entry.listId}
              className="flex items-center justify-between gap-3 border-t py-2.5 first:border-t-0"
            >
              <span className="flex min-w-0 flex-col">
                <span className="truncate font-medium text-sm">{entry.name}</span>
                <span className="text-muted-foreground text-xs">
                  From {formatDate(entry.effectiveFrom)}
                  {entry.source === 'unit' && ' · its own price'}
                </span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1">
                <span className="text-sm tabular-nums">
                  {entry.price ? formatNaira(entry.price) : 'No price'}
                </span>
                <StatusBadge tone={PHASE_TONE[entry.phase]}>{phaseLabel(entry.phase)}</StatusBadge>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
