import type { UnitCounts } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { LOOK_CLASS } from './unit-tile'
import { LEGEND } from './unit-words'

/** "Available · 16", "Reserved · 6"…: the tiles' colours, with their counts in words. */
export function UnitLegend({ counts }: { counts: UnitCounts }) {
  return (
    <ul
      aria-label="Legend"
      className="flex flex-wrap gap-x-4 gap-y-1.5 text-muted-foreground text-xs tabular-nums"
    >
      {LEGEND.map((item) => (
        <li key={item.look} className="flex items-center gap-1.5">
          <span
            aria-hidden
            className={cn(
              'relative size-3 overflow-hidden rounded-sm border',
              item.look === 'available' && 'border-[1.5px]',
              LOOK_CLASS[item.look],
            )}
          >
            {item.look === 'blocked' && (
              <span className="absolute inset-x-0 top-0 h-0.5 bg-status-rose" />
            )}
          </span>
          {item.label} · {counts[item.count].toLocaleString('en-NG')}
        </li>
      ))}
      {counts.noPrice > 0 && (
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="size-3 rounded-sm border border-dashed bg-card" />
          No price · {counts.noPrice.toLocaleString('en-NG')}
        </li>
      )}
    </ul>
  )
}
