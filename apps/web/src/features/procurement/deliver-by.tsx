import type { PoRow } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { deliverByCell } from './procurement-words'

const tones = {
  amber: 'font-semibold text-status-amber-fg',
  rose: 'font-semibold text-status-rose-fg',
} as const

/**
 * A PO's Deliver by (the Purchases tab, the Purchase orders table and cards): amber "Due today",
 * rose once late while open; nothing once the PO is received, closed or cancelled.
 * - `labelled` (no column header above it): "Deliver by 27 Nov".
 * - `stacked` (table cells): "10 days late" on its own line under the date, as the Status cell;
 *   otherwise inline, "Deliver by 27 Nov · 10 days late".
 */
export function DeliverBy({
  po,
  today,
  labelled = false,
  stacked = false,
}: {
  po: Pick<PoRow, 'status' | 'deliverBy'>
  today: string
  labelled?: boolean
  stacked?: boolean
}) {
  const cell = deliverByCell(po, today)
  if (!cell) return null
  const tone = cell.tone ? tones[cell.tone] : undefined
  const text = labelled && cell.tone !== 'amber' ? `Deliver by ${cell.text}` : cell.text
  if (stacked) {
    return (
      <>
        <span className={cn('block tabular-nums', tone)}>{text}</span>
        {cell.late && (
          <span className="mt-0.5 block text-status-rose-fg text-xs tabular-nums">{cell.late}</span>
        )}
      </>
    )
  }
  return (
    <span className={cn('tabular-nums', tone)}>
      {text}
      {cell.late && ` · ${cell.late}`}
    </span>
  )
}
