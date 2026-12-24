import { useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { PlusIcon, XIcon } from 'lucide-react'
import { type ReactNode, useId } from 'react'
import { BeaconCards } from './beacon-cards'
import { BeaconCell, CELLS, type Cell, cellId, type GridHandlers, rowProblem } from './beacon-cell'
import type { DraftBeacon, DraftProblems } from './boundary-values'
import { BOUNDARY_COPY, beaconLabel, closingSideLine } from './boundary-words'

export type { Cell } from './beacon-cell'
export { cellId } from './beacon-cell'

/** Below this the beacons are cards: a table would scroll sideways (UI review). */
const CARDS_QUERY = '(max-width: 639px)'

type Props = GridHandlers & {
  beacons: readonly DraftBeacon[]
  /** The problems showing, by place (`<row key>.easting`, `<row key>`). */
  problems: DraftProblems
  /** Each row's side length, the one ending at its beacon from the one before ("305.1"). */
  sides: Readonly<Record<string, string | null>>
  /** The side from the last beacon back to the first, on its own line under the grid. */
  closing: { from: string; to: string; metres: string } | null
  disabled?: boolean
}

/**
 * Puts the cursor on a problem's field (excellence checklist: focus the first error): a cell, a
 * row's easting (the ring's problems name a row), the first easting for the whole grid, the
 * system or the area.
 */
export function focusPlace(root: HTMLElement | null, place: string): void {
  if (!root) return
  // Places are our own row keys ("beacon-12") and field names: nothing to escape.
  const target =
    root.querySelector<HTMLElement>(`[data-place="${place}"]`) ??
    root.querySelector<HTMLElement>(`[data-place="${place}.easting"]`) ??
    (place === 'beacons' ? root.querySelector<HTMLElement>('[data-place$=".easting"]') : null)
  if (!target) return
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  target.scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' })
  target.focus({ preventScroll: true })
}

/**
 * The beacon table (ParcelEditor board): Beacon · Easting (m) · Northing (m) · Side (m) · remove;
 * cards on phones. Enter moves down a column (and adds a row at the bottom), like a spreadsheet;
 * pasting a copied table into any cell fills the grid. In a narrow sheet Side gives way.
 */
export function BeaconGrid({ beacons, problems, sides, closing, disabled, ...handlers }: Props) {
  const prefix = useId()
  const cards = useMediaQuery(CARDS_QUERY)
  const focus = (key: string, cell: Cell) =>
    window.requestAnimationFrame(() => document.getElementById(cellId(prefix, key, cell))?.focus())
  const onEnter = (index: number, cell: Cell) => {
    const below = beacons[index + 1]
    focus(below ? below.key : handlers.onAdd(), cell)
  }
  const shared = { problems, prefix, disabled, onEnter, handlers }

  return (
    <div className="flex flex-col gap-2.5">
      {cards ? (
        <BeaconCards beacons={beacons} sides={sides} {...shared} />
      ) : (
        <div className="vento-beacon-box overflow-x-auto rounded-[10px] border">
          <table className="vento-beacon-grid w-full text-[13px]">
            <caption className="sr-only">{BOUNDARY_COPY.beacons}</caption>
            <colgroup>
              <col />
              <col />
              <col />
              <col />
              <col />
            </colgroup>
            <thead>
              <tr className="border-b text-left font-semibold text-[11px] text-muted-foreground uppercase tracking-wide">
                <th scope="col" className="px-3 py-2.5">
                  {BOUNDARY_COPY.beacon}
                </th>
                <th scope="col" className="px-3 py-2.5 text-right">
                  {BOUNDARY_COPY.easting}
                </th>
                <th scope="col" className="px-3 py-2.5 text-right">
                  {BOUNDARY_COPY.northing}
                </th>
                <th scope="col" className="px-1.5 py-2.5 text-right">
                  {BOUNDARY_COPY.side}
                </th>
                <th scope="col">
                  <span className="sr-only">{BOUNDARY_COPY.removeBeacon}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {beacons.map((b, i) => {
                const problem = rowProblem(problems, b.key)
                return (
                  <BeaconRow
                    key={b.key}
                    problem={
                      problem && (
                        <p
                          id={`${prefix}-${b.key}-error`}
                          className="text-[13px] text-destructive leading-snug"
                        >
                          {problem}
                        </p>
                      )
                    }
                  >
                    {CELLS.map((cell) => (
                      <td key={cell} className="px-1.5 py-1.5">
                        <BeaconCell beacon={b} index={i} cell={cell} {...shared} />
                      </td>
                    ))}
                    <td className="px-1.5 py-1.5 text-right text-muted-foreground tabular-nums">
                      {sides[b.key] ?? '–'}
                    </td>
                    <td className="py-1.5 pr-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        disabled={disabled}
                        onClick={() => handlers.onRemove(b.key)}
                        aria-label={`${BOUNDARY_COPY.removeBeacon} ${beaconLabel(b.label, i)}`}
                        className="text-muted-foreground max-md:size-11"
                      >
                        <XIcon aria-hidden />
                      </Button>
                    </td>
                  </BeaconRow>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {closing && (
        <p className="text-muted-foreground text-xs tabular-nums">{closingSideLine(closing)}</p>
      )}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={disabled}
        onClick={() => focus(handlers.onAdd(), 'easting')}
        className="self-start text-link hover:text-link-hover max-md:h-11"
      >
        <PlusIcon aria-hidden />
        {BOUNDARY_COPY.addBeacon}
      </Button>
    </div>
  )
}

/** A beacon's row, and under it (its own row, spanning the grid) the row's problem. */
function BeaconRow({ problem, children }: { problem: ReactNode; children: ReactNode }) {
  return (
    <>
      <tr className={cn(!problem && 'border-b last:border-b-0')}>{children}</tr>
      {problem && (
        <tr className="border-b last:border-b-0">
          <td colSpan={5} className="px-3 pb-2">
            {problem}
          </td>
        </tr>
      )}
    </>
  )
}
