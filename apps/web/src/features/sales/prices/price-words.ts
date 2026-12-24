import {
  PRICE_CHARGE_DUE_LABELS,
  PRICE_LIST_PHASE_LABELS,
  type PriceCharge,
  type PriceListPhase,
  type PriceOverview,
} from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'
import { naira } from '@/features/projects/costs/money-words'

/* Price lists copy (spec "UI copy"). */

type Column = PriceOverview['columns'][number]

export const PHASE_TONE = {
  current: 'emerald',
  scheduled: 'blue',
  superseded: 'slate',
} as const satisfies Record<PriceListPhase, 'emerald' | 'blue' | 'slate'>

export const phaseLabel = (phase: PriceListPhase) => PRICE_LIST_PHASE_LABELS[phase]

/** "5.0000" → "5%", "2.5000" → "2.5%". */
export function percentShown(percent: string): string {
  const [whole = '0', fraction = ''] = percent.split('.')
  const kept = fraction.replace(/0+$/, '')
  return `${Number(whole)}${kept ? `.${kept}` : ''}%`
}

/** "Legal fee · 5% · with the deposit". */
export function chargeLine(
  c: Pick<PriceCharge, 'name' | 'basis' | 'amount' | 'percent' | 'due'>,
): string {
  const amount = c.basis === 'percent' ? percentShown(c.percent ?? '0') : naira(c.amount ?? '0')
  return `${c.name} · ${amount} · ${PRICE_CHARGE_DUE_LABELS[c.due]}`
}

/** The day before an ISO date: "2027-02-01" → "2027-01-31". */
export function dayBefore(date: string): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

/**
 * When a column's prices apply: "From 1 Feb 2027", or "1 Nov 2026 – 31 Jan 2027" once a later
 * approved list takes over (worked out from dates, never stored).
 */
export function columnDates(columns: readonly Column[], index: number): string {
  const column = columns[index]
  if (!column) return ''
  const next =
    column.phase === 'draft' ? undefined : columns.slice(index + 1).find((c) => c.phase !== 'draft')
  const from = formatDate(column.effectiveFrom)
  return next ? `${from} – ${formatDate(dayBefore(next.effectiveFrom))}` : `From ${from}`
}

/** A draft's state: waiting, or what ended its last request; null for a plain draft. */
export function draftLine(column: Pick<Column, 'waiting' | 'lastDecision'>): {
  tone: 'amber' | 'rose' | 'slate'
  text: string
} | null {
  if (column.waiting) {
    return { tone: 'amber', text: `Waiting for approval by ${column.waiting.waitingFor}` }
  }
  const d = column.lastDecision
  if (!d) return null
  if (d.outcome === 'rejected') {
    const by = d.by ? `Rejected by ${d.by}` : 'Rejected'
    return { tone: 'rose', text: d.comment ? `${by}: ${d.comment}` : by }
  }
  return {
    tone: 'slate',
    text:
      d.outcome === 'expired'
        ? 'The approval request expired. Send it again.'
        : 'Request cancelled',
  }
}

/** "Victoria Gardens Phase 2 · Phase 2 prices · current from 1 Nov 2026". */
export function priceListsLine(projectName: string, columns: readonly Column[]): string {
  const current = columns.find((c) => c.phase === 'current')
  return current
    ? `${projectName} · ${current.name} · current from ${formatDate(current.effectiveFrom)}`
    : `${projectName} · no current price list`
}

/** "+8.2%" stays; "new" reads "New". */
export const changeShown = (change: string | null) => (change === 'new' ? 'New' : (change ?? '—'))

export const PRICE_LISTS_COPY = {
  title: 'Price lists',
  newList: 'New price list',
  nextPhase: 'Schedule next phase',
  openDraft: 'Open draft',
  signed: 'A signed price never changes.',
  empty:
    'No price lists yet. A price list sets each unit type’s price from a date; Finance approves it.',
  noUnits: 'Add units first: a price list prices the project’s unit types.',
  pick: 'Pick a project to see its price lists.',
  locked: "Approved prices don't change. Schedule the next phase instead.",
  loadError: "Price lists couldn't load. Check your connection and try again.",
} as const
