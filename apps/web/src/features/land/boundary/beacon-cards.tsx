import { XIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { BeaconCell, type Cell, type GridHandlers, rowProblem } from './beacon-cell'
import type { DraftBeacon, DraftProblems } from './boundary-values'
import { BOUNDARY_COPY, beaconLabel } from './boundary-words'

type Props = {
  beacons: readonly DraftBeacon[]
  problems: DraftProblems
  sides: Readonly<Record<string, string | null>>
  prefix: string
  disabled?: boolean
  onEnter: (index: number, cell: Cell) => void
  handlers: GridHandlers
}

/**
 * Phones (below 640 px): a card per beacon instead of a table, so nothing scrolls sideways. The
 * label on top with remove beside it, easting and northing side by side, the side under them.
 */
export function BeaconCards({
  beacons,
  problems,
  sides,
  prefix,
  disabled,
  onEnter,
  handlers,
}: Props) {
  const cell = (b: DraftBeacon, i: number, c: Cell, className?: string) => (
    <BeaconCell
      beacon={b}
      index={i}
      cell={c}
      prefix={prefix}
      problems={problems}
      disabled={disabled}
      onEnter={onEnter}
      handlers={handlers}
      className={className}
    />
  )
  return (
    <ol aria-label={BOUNDARY_COPY.beacons} className="flex flex-col gap-2">
      {beacons.map((b, i) => {
        const name = beaconLabel(b.label, i)
        const problem = rowProblem(problems, b.key)
        const side = sides[b.key]
        const before = beacons[i - 1]
        return (
          <li key={b.key} className="flex flex-col gap-2 rounded-[10px] border p-3">
            <div className="flex items-center gap-2">
              {cell(b, i, 'label', 'min-w-0 flex-1')}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={disabled}
                onClick={() => handlers.onRemove(b.key)}
                aria-label={`${BOUNDARY_COPY.removeBeacon} ${name}`}
                className="size-11 shrink-0 text-muted-foreground"
              >
                <XIcon aria-hidden />
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <span className="flex min-w-0 flex-col gap-1 text-muted-foreground text-xs">
                <span aria-hidden>{BOUNDARY_COPY.easting}</span>
                {cell(b, i, 'easting')}
              </span>
              <span className="flex min-w-0 flex-col gap-1 text-muted-foreground text-xs">
                <span aria-hidden>{BOUNDARY_COPY.northing}</span>
                {cell(b, i, 'northing')}
              </span>
            </div>
            {side && before && (
              <p className="text-muted-foreground text-xs tabular-nums">
                Side from {beaconLabel(before.label, i - 1)}: {side} m
              </p>
            )}
            {problem && (
              <p
                id={`${prefix}-${b.key}-error`}
                className="text-[13px] text-destructive leading-snug"
              >
                {problem}
              </p>
            )}
          </li>
        )
      })}
    </ol>
  )
}
