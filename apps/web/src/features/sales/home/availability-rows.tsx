import { Link } from '@tanstack/react-router'
import type { SalesHome } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { availabilityLine } from './sales-home-words'

type Row = SalesHome['availability'][number]

const PARTS = [
  { key: 'available', label: 'available', bar: 'bg-brand' },
  { key: 'reserved', label: 'reserved', bar: 'bg-status-amber' },
  { key: 'sold', label: 'sold', bar: 'bg-status-blue' },
  { key: 'notReleased', label: 'not released', bar: 'bg-status-slate-border' },
  // As the grid's blocked tiles: slate with a rose line.
  { key: 'blocked', label: 'blocked', bar: 'border-t-2 border-status-rose bg-status-slate' },
] as const

/** A project's units as one stacked bar: available, reserved, sold, not released, blocked. */
export function AvailabilityBar({ row }: { row: Row }) {
  return (
    <div aria-hidden className="flex h-2 overflow-hidden rounded-full bg-muted">
      {PARTS.map((part) =>
        row[part.key] > 0 ? (
          <span
            key={part.key}
            className={cn('h-full', part.bar)}
            style={{ width: `${(row[part.key] / Math.max(row.total, 1)) * 100}%` }}
          />
        ) : null,
      )}
    </div>
  )
}

/**
 * *Availability* (spec "Role homes"): per project its bar and counts; the name opens that
 * project's grid or price lists. Home's panel and the Units page's project picker share it.
 */
export function AvailabilityRows({
  rows,
  to = '/sales/units',
}: {
  rows: readonly Row[]
  to?: '/sales/units' | '/sales/price-lists'
}) {
  return (
    <ul className="flex flex-col">
      {rows.map((row) => (
        <li key={row.projectId} className="border-t first:border-t-0">
          <Link
            to={to}
            search={(prev) => ({
              entity: (prev as { entity?: string }).entity,
              project: row.projectId,
            })}
            preload="intent"
            className="group flex flex-col gap-2 rounded-md py-3 outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span className="flex items-baseline justify-between gap-3">
              <span className="truncate font-semibold text-[13px] group-hover:underline">
                {row.name}
              </span>
              <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                {row.available} of {row.total} available
              </span>
            </span>
            <AvailabilityBar row={row} />
            <span className="text-muted-foreground text-xs tabular-nums">
              {availabilityLine(row)}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}
