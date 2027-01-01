import {
  Decimal,
  dueDateText,
  paidText,
  UNMATCHED_REASON_LABELS,
  UNMATCHED_REASONS,
  type UnmatchedReason,
  type UnmatchedRow,
} from '@vento/shared'
import type { StatusTone } from '@vento/ui/components/status-badge'
import { formatDate } from '@vento/ui/lib/format'

/* Unmatched money in's copy (Finance slice 12 plan §7; the reasons' words are the API's). */

export const UNMATCHED_COPY = {
  title: 'Unmatched money in',
  back: 'Receipts',
  what: "Paystack payments we couldn't place for certain. Each is held in suspense until it's matched.",
  matchedWhat: 'Payments matched to a sale, with their receipts.',
  closedWhat: 'Foreign money refunded in Paystack.',
  empty: "Nothing to match. Money that can't be matched for certain waits here.",
  filteredEmpty: 'No payments with this reason.',
  showAll: 'Show all reasons',
  loadError: "Unmatched money in couldn't load. Check your connection and try again.",
  itemError: "This payment's details couldn't load.",
  itemGone: "This payment isn't in Unmatched money in any more.",
  pick: 'Pick a payment to see what happened and what to do.',
  whatToDo: 'What to do',
  reasonsLabel: 'Reason',
  referenceCopied: 'Reference copied',
  copyReference: 'Copy reference',
  notGiven: 'Not given',
  close: 'Close',
  statusLabel: 'Show payments',
  matchedEmpty: 'Nothing matched yet. Money you match to a sale shows here with its receipt.',
  closedEmpty: 'Nothing closed. Foreign money refunded in Paystack shows here.',
  clearedWhat: 'Money that wasn’t a buyer’s, cleared with an approved journal.',
  clearedEmpty: 'Nothing cleared. Money you clear with a journal shows here once it posts.',
  statusHeader: 'Status',
  sourceLabel: 'Where the money came from',
  paystack: 'Paystack',
  statements: 'Bank statements',
  linesWhat:
    "Bank statement credits the exact rules couldn't place. Match each to a buyer, or mark it as not buyer money.",
  linesMatchedWhat: 'Bank statement credits matched to a sale, a receipt or a journal.',
  linesEmpty: 'Nothing to match. Statement credits the rules can’t place wait here.',
  linesMatchedEmpty: 'Nothing matched yet. Lines you match show here.',
} as const

/** The chips over the list: the queue (the default), then what became of the rest. */
export const UNMATCHED_STATUS_CHIPS = [
  { value: 'open', label: 'Open' },
  { value: 'resolved', label: 'Matched' },
  { value: 'dismissed', label: 'Closed' },
  { value: 'cleared', label: 'Cleared' },
] as const

/** Bank statement lines: waiting, or matched (slice 14). */
export const LINE_STATUS_CHIPS = [
  { value: 'open', label: 'Open' },
  { value: 'resolved', label: 'Matched' },
] as const

export type UnmatchedStatusChip = (typeof UNMATCHED_STATUS_CHIPS)[number]['value']

/** The Reason filter: "All reasons", then each reason's chip words. */
export const UNMATCHED_REASON_OPTIONS: readonly {
  value: UnmatchedReason | 'all'
  label: string
}[] = [
  { value: 'all', label: 'All reasons' },
  ...UNMATCHED_REASONS.map((value) => ({ value, label: UNMATCHED_REASON_LABELS[value] })),
]

/**
 * The reason's chip: amber while it waits to be matched; rose where only Paystack can put it
 * right (a refund); slate where it's already inside the opening balances.
 */
export function reasonTone(reason: UnmatchedReason): StatusTone {
  if (reason === 'currency_not_ngn') return 'rose'
  if (reason === 'before_books_start') return 'slate'
  return 'amber'
}

/** The row's chip: its reason while it waits, else what became of it. */
export function rowLabel(r: Pick<UnmatchedRow, 'status' | 'reason'>): string {
  if (r.status === 'resolved') return 'Matched'
  if (r.status === 'dismissed') return 'Closed'
  if (r.status === 'cleared') return 'Cleared'
  return UNMATCHED_REASON_LABELS[r.reason]
}

export function rowTone(r: Pick<UnmatchedRow, 'status' | 'reason'>): StatusTone {
  if (r.status === 'resolved' || r.status === 'cleared') return 'emerald'
  if (r.status === 'dismissed') return 'slate'
  return reasonTone(r.reason)
}

/** "2 payments · ₦3,100,000.00" (the naira rows' sum; a queue of foreign money has none). */
export function countLine(total: number, naira: string): string {
  const n = total === 1 ? '1 payment' : `${total.toLocaleString('en-NG')} payments`
  return new Decimal(naira).gt(0) ? `${n} · ${paidText(naira, 'NGN')}` : n
}

/** "Paystack · Victoria Gardens Dev. Ltd". */
export const fromText = (company: string) => `Paystack · ${company}`

/** "₦2,479,167.00 · 25 Nov 2026": the details' title. */
export const itemTitle = (r: { amount: string; currency: string; receivedOn: string }) =>
  `${paidText(r.amount, r.currency)} · ${dueDateText(r.receivedOn)}`

const LAGOS_TIME = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

/** "28 Oct 2026, 14:32" in Lagos. */
export function paidAtText(iso: string): string {
  const at = new Date(iso)
  return `${formatDate(iso)}, ${LAGOS_TIME.format(at)}`
}

/** "2 Jan 2027": the Lagos day of a moment. */
export const lagosDayText = (iso: string) => formatDate(iso)

type ByAt = { by: string; at: string }

/** "Left for later by Aisha Bello · 2 Jan 2027". */
export const leftText = (left: ByAt) => `Left for later by ${left.by} · ${lagosDayText(left.at)}`

/** "Matched by Aisha Bello · 2 Jan 2027 · RCT-0212". */
export const matchedText = (r: ByAt & { receipt: { number: string } }) =>
  `Matched by ${r.by} · ${lagosDayText(r.at)} · ${r.receipt.number}`

/** "Closed by Aisha Bello · 2 Jan 2027 · refunded in Paystack". */
export const closedText = (c: ByAt) =>
  `Closed by ${c.by} · ${lagosDayText(c.at)} · refunded in Paystack`

/** The view's sentence under the title, and its empty words. */
export const viewWords = (view: UnmatchedStatusChip) =>
  view === 'resolved'
    ? { what: UNMATCHED_COPY.matchedWhat, empty: UNMATCHED_COPY.matchedEmpty }
    : view === 'dismissed'
      ? { what: UNMATCHED_COPY.closedWhat, empty: UNMATCHED_COPY.closedEmpty }
      : view === 'cleared'
        ? { what: UNMATCHED_COPY.clearedWhat, empty: UNMATCHED_COPY.clearedEmpty }
        : { what: UNMATCHED_COPY.what, empty: UNMATCHED_COPY.empty }

/** "Cleared with JE-0262 by Tunde Ola · 3 Jan 2027". */
export const clearedText = (c: ByAt & { journal: { number: string } }) =>
  `Cleared with ${c.journal.number} by ${c.by} · ${lagosDayText(c.at)}`

/** Once one is matched, the next payment down takes its place (or the one before, at the end). */
export function nextOf(
  rows: readonly { id: string }[],
  id: string | undefined,
): string | undefined {
  const at = rows.findIndex((r) => r.id === id)
  if (at < 0) return undefined
  return (rows[at + 1] ?? rows[at - 1])?.id
}
