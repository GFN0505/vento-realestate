import { type GrnLine, type GrnRow, REJECT_REASON_LABELS } from '@vento/shared'
import { formatDayMonth } from '@vento/ui/lib/format'
import { amountText, quantityText } from '@/features/projects/costs/boq-words'
import { hasQuantity } from './quantity-math'

/*
 * Goods received's words on the PO page (slice 4 PR 7): the Deliveries rows and the receipt
 * sheet. Plain functions, tested without rendering.
 */

const time = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'Africa/Lagos',
})

/** "1,200 bags accepted · 20 rejected" for the first line, "+ 2 more lines" after it. */
export function receiptSummary(receipt: Pick<GrnRow, 'lines'>): string {
  const [first, ...rest] = receipt.lines
  if (!first) return ''
  const parts = [`${amountText(first.accepted, first.unit)} accepted`]
  if (hasQuantity(first.rejected)) parts.push(`${quantityText(first.rejected)} rejected`)
  if (rest.length > 0) parts.push(`+ ${rest.length} more ${rest.length === 1 ? 'line' : 'lines'}`)
  return parts.join(' · ')
}

/** "Damaged · 20 torn bags": why part of a line was turned away. */
export function rejectWords(line: Pick<GrnLine, 'rejectReason' | 'rejectNote'>): string | null {
  if (!line.rejectReason) return null
  const reason = REJECT_REASON_LABELS[line.rejectReason]
  return line.rejectNote ? `${reason} · ${line.rejectNote}` : reason
}

/**
 * How it reached Vento Real Estate: "Saved offline · synced 18:02" for a delivery that waited on
 * a phone, else "Recorded 3 Dec, 18:02".
 */
export function arrivalWords(receipt: Pick<GrnRow, 'queued' | 'receivedAt'>): string {
  const at = time.format(new Date(receipt.receivedAt))
  return receipt.queued
    ? `Saved offline · synced ${at}`
    : `Recorded ${formatDayMonth(receipt.receivedAt)}, ${at}`
}

/** The Deliveries row's who and how: "Halima Yusuf · Saved offline · synced 18:02". */
export function receiptMeta(receipt: Pick<GrnRow, 'recordedBy' | 'queued' | 'receivedAt'>) {
  return `${receipt.recordedBy.name} · ${arrivalWords(receipt)}`
}

/** "Reversed by Kunle Ojo on 4 Dec · “Entered on the wrong PO”". */
export function reversedWords(reversed: NonNullable<GrnRow['reversed']>): string {
  return `Reversed by ${reversed.by.name} on ${formatDayMonth(reversed.at)} · “${reversed.reason}”`
}

/** What reversing takes back, for the confirm. */
export function reverseWords(receipt: Pick<GrnRow, 'lines' | 'po'>): string {
  const first = receipt.lines[0]
  const what = first ? amountText(first.accepted, first.unit) : 'These goods'
  const more = receipt.lines.length > 1 ? ' and the other lines' : ''
  return `${what}${more} come off ${receipt.po.reference}'s received quantity and actual cost. The record stays, struck through, with your reason.`
}
