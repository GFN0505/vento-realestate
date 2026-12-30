import { type BooksRow, dueDateText, firstBooksDay, type VatOnCosts } from '@vento/shared'

/*
 * Books settings' words (Finance slice 3 plan §8, spec UI copy). "Company", never "entity".
 * Refusals are the server's own words (`packages/shared/src/ledger/words.ts`).
 */

export const BOOKS_COPY = {
  title: 'Books settings',
  description: 'Where each company’s books in Vento Real Estate begin',
  allCompanies: 'Pick a company to set its start date and opening balances.',
  startLabel: 'Books in Vento Real Estate start after',
  startHint: 'Receipts on or before this date are already in your old books.',
  startFixedSent: 'Fixed while the opening balances wait for approval.',
  startFixed: 'Fixed because the books have started.',
  vatLabel: 'VAT on costs',
  whtSmallLabel: 'Small company for WHT',
  whtSmallHint:
    'Your accountant confirms each year that this company is a small company under the Nigeria Tax Act. A small company doesn’t deduct WHT from a vendor with a TIN while the month’s payments to them stay within the limit.',
  save: 'Save',
  saved: 'Books settings saved',
  openingTitle: 'Opening balances',
  loadError: "Books settings couldn't load. Check your connection and try again.",
  listError: "The companies couldn't load. Check your connection and try again.",
  noCompanies: 'No companies yet. Add one in Settings, then start its books here.',
  readOnly: 'You can see the books settings. Only owners, admins and Finance can change them.',
  tryAgain: 'Try again',
} as const

export const VAT_ON_COSTS_WORDS: Readonly<Record<VatOnCosts, { label: string; detail: string }>> = {
  add_to_cost: {
    label: 'Add to the cost',
    detail: 'Sells only land or buildings',
  },
  claim_back: {
    label: 'Claim back',
    detail: 'Has taxable sales',
  },
}

export type BooksBadge = { tone: 'slate' | 'amber' | 'emerald' | 'blue' | 'rose'; label: string }

/** The company card's badge: Not started, Waiting for approval, Posting · 120 of 214, Started. */
export function booksBadge(b: BooksRow): BooksBadge {
  if (b.state === 'not_started') return { tone: 'slate', label: 'Not started' }
  if (b.state === 'sent') return { tone: 'amber', label: 'Waiting for approval' }
  const c = b.catchUp
  if (c?.stopped) return { tone: 'rose', label: 'Posting stopped' }
  if (c && !c.finished) return { tone: 'blue', label: `Posting · ${countText(c.done, c.total)}` }
  return { tone: 'emerald', label: 'Started' }
}

/** The card's second line: "Start after 30 Nov 2026" once a date is saved. */
export function booksLine(b: BooksRow): string {
  if (!b.ledgerStartOn) return 'No start date yet'
  return `Start after ${dueDateText(b.ledgerStartOn)}`
}

const n = (v: number) => v.toLocaleString('en-NG')

/** "120 of 214"; the done count never shows above the total. */
export const countText = (done: number, total: number) =>
  `${n(Math.min(done, total))} of ${n(total)}`

/** "Posting records since 1 Dec 2026 · 120 of 214". */
export function postingLine(startOn: string, done: number, total: number): string {
  return `Posting records since ${dueDateText(firstBooksDay(startOn))} · ${countText(done, total)}`
}

/** "Posting stopped at receipt RCT-0057: … Fix it and Vento Real Estate carries on." */
export function stoppedLine(stop: { label: string; message: string }): string {
  const message = stop.message.trim().replace(/([^.])$/, '$1.')
  return `Posting stopped at ${stop.label}: ${message} Fix it and Vento Real Estate carries on.`
}

/** The toast once a catch-up the page watched finishes. */
export function caughtUpToast(startOn: string, total: number): string {
  const records = total === 1 ? '1 record' : `All ${n(total)} records`
  return `${records} since ${dueDateText(firstBooksDay(startOn))} ${total === 1 ? 'is' : 'are'} posted`
}

/**
 * Why the start date is pre-filled: "Pre-filled: the month before the first receipt (RCT-0001 on
 * 3 Dec 2026)", or the last month-end before today with no receipts.
 */
export function prefillReason(b: Pick<BooksRow, 'firstReceiptOn' | 'firstReceiptNumber'>): string {
  if (!b.firstReceiptOn) return 'Pre-filled: the last month-end before today.'
  const which = b.firstReceiptNumber ? `${b.firstReceiptNumber} on ` : ''
  return `Pre-filled: the month before the first receipt (${which}${dueDateText(b.firstReceiptOn)}).`
}
