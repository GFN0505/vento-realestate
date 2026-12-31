import {
  Decimal,
  dueDateText,
  paidText,
  UNMATCHED_REASON_LABELS,
  UNMATCHED_REASONS,
  type UnmatchedReason,
} from '@vento/shared'
import type { StatusTone } from '@vento/ui/components/status-badge'

/* Unmatched money in's copy (Finance slice 12 plan §7; the reasons' words are the API's). */

export const UNMATCHED_COPY = {
  title: 'Unmatched money in',
  back: 'Receipts',
  what: "Paystack payments we couldn't place for certain. Each is held in suspense until it's matched.",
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
} as const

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
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(at)
  return `${dueDateText(day)}, ${LAGOS_TIME.format(at)}`
}
