import { cn } from '@vento/ui/lib/utils'
import { Input } from '@vento/ui/ui/input'
import type { ClipboardEvent, KeyboardEvent } from 'react'
import type { DraftBeacon, DraftProblems } from './boundary-values'
import { beaconLabel } from './boundary-words'

export type Cell = 'label' | 'easting' | 'northing'
export const CELLS: readonly Cell[] = ['label', 'easting', 'northing']

export type GridHandlers = {
  onCell: (key: string, cell: Cell, value: string) => void
  onLeave: (key: string, cell: Cell) => void
  /** Adds a row and returns its key (Enter on the last row, or Add beacon). */
  onAdd: () => string
  onRemove: (key: string) => void
  /** Multi-line or tabbed text pasted into a cell: the whole table, as Paste from Excel. */
  onPasteTable: (text: string) => void
}

export const cellId = (prefix: string, key: string, cell: Cell) => `${prefix}-${key}-${cell}`

/** A row's first problem: its own cells first, then the ring's (which names the row). */
export const rowProblem = (problems: DraftProblems, key: string) =>
  CELLS.map((c) => problems[`${key}.${c}`]).find(Boolean) ?? problems[key]

type Props = {
  beacon: DraftBeacon
  index: number
  cell: Cell
  prefix: string
  problems: DraftProblems
  disabled?: boolean
  /** Enter: the same column on the next row (a spreadsheet's Enter). */
  onEnter: (index: number, cell: Cell) => void
  handlers: GridHandlers
  className?: string
}

/** One cell of a beacon, the same in the table and the phone's cards. */
export function BeaconCell({
  beacon: b,
  index,
  cell,
  prefix,
  problems,
  disabled,
  onEnter,
  handlers,
  className,
}: Props) {
  const name = beaconLabel(b.label, index)
  const problem = rowProblem(problems, b.key)
  const invalid =
    Boolean(problems[`${b.key}.${cell}`]) || (cell !== 'label' && Boolean(problems[b.key]))

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    // Never the form's submit: Enter in the grid is a spreadsheet's Enter.
    event.preventDefault()
    onEnter(index, cell)
  }

  function onPaste(event: ClipboardEvent<HTMLInputElement>) {
    const text = event.clipboardData.getData('text/plain')
    if (!/[\n\t]/.test(text.trim())) return
    event.preventDefault()
    handlers.onPasteTable(text)
  }

  return (
    <Input
      id={cellId(prefix, b.key, cell)}
      data-place={`${b.key}.${cell}`}
      name={`beacon-${index + 1}-${cell}`}
      value={b[cell]}
      // A long label reads in full on hover where the column clips it.
      title={cell === 'label' && b.label ? b.label : undefined}
      disabled={disabled}
      onChange={(e) => handlers.onCell(b.key, cell, e.target.value)}
      onBlur={() => handlers.onLeave(b.key, cell)}
      onKeyDown={onKeyDown}
      onPaste={onPaste}
      aria-label={
        cell === 'label'
          ? `Beacon ${index + 1} label`
          : `${cell === 'easting' ? 'Easting' : 'Northing'}, ${name}`
      }
      aria-invalid={invalid || undefined}
      aria-describedby={problem ? `${prefix}-${b.key}-error` : undefined}
      autoComplete="off"
      autoCapitalize={cell === 'label' ? 'characters' : 'off'}
      spellCheck={false}
      inputMode={cell === 'label' ? 'text' : 'decimal'}
      enterKeyHint="next"
      placeholder={cell === 'label' ? `Beacon ${index + 1}` : undefined}
      className={cn(cell !== 'label' && 'text-right tabular-nums', className)}
    />
  )
}
