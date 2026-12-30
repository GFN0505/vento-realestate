import {
  Decimal,
  dueDateText,
  moneyText,
  type RemittanceRow,
  type WhtDueState,
  type WhtPeriod,
  whtDueWords,
} from '@vento/shared'
import type { StatusTone } from '@vento/ui/components/status-badge'

/*
 * Taxes' words on screen (Finance slice 10 plan §7; ux-writing). Refusals, the remittance toast
 * and the due words are the server's (`@vento/shared` taxes-words), so the page and a refusal read
 * the same. Say "company", never "entity" (decision 0018). Money always with its currency.
 */

export const TAXES_COPY = {
  title: 'Taxes',
  description: 'WHT kept back from vendors, by tax office and month, and what you’ve remitted.',
  loadError: 'Taxes couldn’t load. Check your connection and try again.',
  earlier: 'Earlier months to remit',
  record: 'Record remittance',
  export: 'Export schedule',
  exported: 'WHT schedule exported',
  exportLimit: 'Export one tax office’s month at a time, or ask your accountant to split it.',
  showPayments: 'Show payments',
  hidePayments: 'Hide payments',
  showNotes: 'Show credit notes',
  hideNotes: 'Hide credit notes',
  email: 'Email credit notes',
  emailAgain: 'Email again',
  emailOne: 'Email',
  download: 'Download',
  reverse: 'Reverse remittance',
  sendReverse: 'Send for approval',
  previousMonth: 'Previous month',
  nextMonth: 'Next month',
  paymentsError: 'These payments couldn’t load.',
  notesError: 'These credit notes couldn’t load.',
  noPayments: 'No payments match this filter.',
  startError: 'This remittance couldn’t open. Check your connection and try again.',
  offline: 'You’re offline. Record it when you’re back online; what you typed stays.',
  reverseOffline: 'You’re offline. Send it when you’re back online.',
  notRecorded: 'This remittance couldn’t be recorded. Close the sheet and try again.',
  nothingToRemit: 'Nothing is left to remit this month.',
  paidOn: 'Paid on',
  from: 'From account',
  note: 'Note (optional)',
  addNote: 'Add a note',
  noCompanies: 'No company’s WHT to show yet. WHT shows here once a company’s books are started.',
  openAccounting: 'Open Accounting',
  emptyHint: 'WHT is kept back when a vendor’s bill is paid.',
  openBills: 'Open bills to pay',
  emailRest: 'Email the rest',
  addEmail: 'Add email',
  emailOffline: 'You’re offline. Email them when you’re back online.',
} as const

const ngn = (amount: string | Decimal) => moneyText(amount, 'NGN')
const n = (count: number) => count.toLocaleString('en-NG')
const plural = (count: number, one: string, many = `${one}s`) =>
  `${n(count)} ${count === 1 ? one : many}`

/** "No WHT kept back in December 2026." */
export const emptyMonthText = (label: string) => `No WHT kept back in ${label}.`

/** "No WHT kept back in December 2026 by Parkview Homes Ltd or Lekki Pearl Ltd." */
export function quietCompaniesText(names: readonly string[], label: string): string {
  const who =
    names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`
  return `No WHT kept back in ${label} by ${who}.`
}

/** "WHT to NRS", "WHT to Ogun State IRS" (board Finance's card). */
export const periodTitle = (p: Pick<WhtPeriod, 'authorityLabel'>) => `WHT to ${p.authorityLabel}`

export const DUE_TONE: Readonly<Record<WhtDueState, StatusTone>> = {
  due: 'slate',
  due_soon: 'amber',
  overdue: 'rose',
  remitted: 'emerald',
  remitted_late: 'emerald',
}

const live = (p: Pick<WhtPeriod, 'remittances'>) => p.remittances.filter((r) => !isReversed(r))
export const isReversed = (r: RemittanceRow) => r.reversal?.state === 'reversed'

/** The newest live remittance's day, or null. */
export function lastRemittedOn(p: Pick<WhtPeriod, 'remittances'>): string | null {
  return live(p).reduce<string | null>((m, r) => (m && m > r.paidOn ? m : r.paidOn), null)
}

/**
 * The badge: the server's due words, or with no due-date rule (its words are then the missing
 * rule's, shown on their own line) "No due date" while anything is left.
 */
export function dueBadgeText(p: WhtPeriod): string {
  if (p.dueOn) return p.dueWords
  return whtDueWords({ state: p.state, days: p.daysLate }, null, lastRemittedOn(p))
}

/** With no due-date rule, the server says so ("No due-date rule for … Ask … support."). */
export const missingRuleText = (p: WhtPeriod): string | null => (p.dueOn ? null : p.dueWords)

/** The card's figure: what is left to remit, or once it's all gone, what was remitted. */
export function periodFigure(p: WhtPeriod): string {
  return ngn(new Decimal(p.left).gt(0) ? p.left : p.remitted)
}

/** "2 payments · 2 vendors", and by when while something is left: "· by 21 Jan 2027". */
export function periodCounts(p: WhtPeriod): string {
  const parts = [plural(p.paymentCount, 'payment'), plural(p.vendors, 'vendor')]
  const left = new Decimal(p.left).gt(0)
  if (left && p.dueOn && p.state !== 'due') parts.push(`by ${dueDateText(p.dueOn)}`)
  return parts.join(' · ')
}

/**
 * Part remitted: "1 of 4 payments left to remit" with why, "1 payment recorded after the
 * remittance of 15 Jan 2027". Null when nothing was remitted yet, or nothing is left.
 */
export function partRemittedText(p: WhtPeriod): { lead: string; why: string } | null {
  const last = lastRemittedOn(p)
  if (!last || !new Decimal(p.left).gt(0)) return null
  const after = p.leftCount === 1 ? 'payment' : 'payments'
  return {
    lead: `${n(p.leftCount)} of ${plural(p.paymentCount, 'payment')} left to remit`,
    why: `${n(p.leftCount)} ${after} recorded after the remittance of ${dueDateText(last)}`,
  }
}

/** A remittance's first line: "₦892,000.00 · paid 15 Jan 2027". */
export const remittanceHead = (r: RemittanceRow) =>
  `${ngn(r.amount)} · paid ${dueDateText(r.paidOn)}`

/** Its second, muted: "Wema Bank ··6789 · ref NRS-WHT-2027-01-0048817" (then the entry and who). */
export const remittanceMeta = (r: RemittanceRow) => `${r.account} · ref ${r.reference}`

/** Both, for the reverse sheet: "₦892,000.00 · paid 15 Jan 2027 · Wema Bank ··6789 · ref …". */
export const remittanceLine = (r: RemittanceRow) => `${remittanceHead(r)} · ${remittanceMeta(r)}`

/** "WHT-CN-0001 to WHT-CN-0002", or the one note. */
export function noteRange(r: RemittanceRow): string {
  const c = r.creditNotes
  if (c.count === 0) return 'No credit notes'
  return c.count === 1 || c.first === c.last ? c.first : `${c.first} to ${c.last}`
}

export type NotesState =
  | { kind: 'cancelled'; text: string }
  | { kind: 'sending'; text: string }
  | { kind: 'failed'; text: string }
  | { kind: 'no_email'; text: string }
  | { kind: 'sent'; text: string }
  | { kind: 'not_sent'; text: string }

/**
 * Where a remittance's credit notes stand, most pressing first: cancelled (its reversal), sending,
 * failed, no email, all emailed, or not emailed yet. "2 emailed · 1 failed".
 */
export function notesState(r: RemittanceRow): NotesState {
  const c = r.creditNotes
  if (isReversed(r)) return { kind: 'cancelled', text: cancelledNotesText(r) }
  const emailed = c.emailed > 0 ? `${n(c.emailed)} emailed` : null
  const withEmailed = (text: string) => (emailed ? `${emailed} · ${text}` : text)
  if (c.queued > 0) return { kind: 'sending', text: withEmailed(`Sending ${n(c.queued)}…`) }
  if (c.failed > 0) return { kind: 'failed', text: withEmailed(`${n(c.failed)} failed`) }
  if (c.noEmail > 0) {
    // Vendors, not notes: one vendor with 22 notes is one vendor without an address.
    const vendors = c.noEmailVendors
    const who =
      vendors === 1
        ? '1 vendor has no email address'
        : `${n(vendors)} vendors have no email address`
    return { kind: 'no_email', text: withEmailed(who) }
  }
  if (c.count > 0 && c.emailed >= c.count) {
    return { kind: 'sent', text: c.count === 1 ? 'Emailed' : `All ${n(c.count)} emailed` }
  }
  return { kind: 'not_sent', text: emailed ?? 'Not emailed yet' }
}

/**
 * A reversed remittance's notes, one muted line: "WHT-CN-0001 to WHT-CN-0003 cancelled. 1 had
 * been emailed, so its vendor is told."
 */
export function cancelledNotesText(r: RemittanceRow): string {
  const c = r.creditNotes
  const head = `${noteRange(r)} cancelled.`
  if (c.emailed === 0) return `${head} None had been emailed.`
  const told = c.emailed === 1 ? 'its vendor is told' : 'their vendors are told'
  return `${head} ${n(c.emailed)} had been emailed, so ${told}.`
}

/** "Record ₦892,000.00 remittance". */
export const recordButtonText = (amount: string | null) =>
  amount === null ? TAXES_COPY.record : `Record ${ngn(amount)} remittance`

/** "₦892,000.00 from 2 payments to 2 vendors". */
export const remitFigureText = (amount: string, count: number, vendors: number) =>
  `${ngn(amount)} from ${plural(count, 'payment')} to ${plural(vendors, 'vendor')}`

/** "Payments up to 15 Jan 2027 · due 21 Jan 2027". */
export function remitUpToText(paidOn: string, dueOn: string | null) {
  const due = dueOn ? ` · due ${dueDateText(dueOn)}` : ''
  return `Payments up to ${dueDateText(paidOn)}${due}`
}

/** "NRS receipt reference": the label the server's refusal names ("Add the NRS receipt reference."). */
export const referenceLabel = (authorityLabel: string) => `${authorityLabel} receipt reference`

/**
 * What reversing does (decision 0086), three short lines: nothing until someone else approves;
 * then the WHT goes back on what is owed and the entry is reversed; the credit notes are
 * cancelled, with the vendors who had them told.
 */
export function reverseRemittanceConsequence(r: RemittanceRow, authorityLabel: string): string[] {
  const entry = r.entry ? ` and ${r.entry.number} is reversed that day` : ''
  const lines = [
    'Nothing changes until someone else approves.',
    `Then ${ngn(r.amount)} goes back on WHT owed to the ${authorityLabel}${entry}.`,
  ]
  if (r.creditNotes.count > 0) {
    const verb = r.creditNotes.count === 1 ? 'is' : 'are'
    lines.push(cancelledNotesText(r).replace(' cancelled.', ` ${verb} cancelled.`))
  }
  return lines
}

/** "Reversal rejected by Olumide Bankole · “The NRS receipt is right.”", expired, out of date. */
export function reversalEndedText(ended: NonNullable<RemittanceRow['reversalEnded']>): string {
  const head =
    ended.how === 'rejected'
      ? `Reversal rejected by ${ended.by}`
      : ended.how === 'expired'
        ? 'Reversal request expired'
        : 'Reversal request out of date: the remittance changed since it was asked'
  return ended.comment ? `${head} · “${ended.comment}”` : head
}

/** "Reversed 20 Jan 2027 by Olumide Bankole · “Wrong reference” · JE-0251". */
export function reversedParts(rev: NonNullable<RemittanceRow['reversal']>): string[] {
  const parts = [`Reversed${rev.on ? ` ${dueDateText(rev.on)}` : ''} by ${rev.by}`]
  if (rev.reason) parts.push(`“${rev.reason}”`)
  if (rev.entry) parts.push(rev.entry.number)
  return parts
}

/** Earlier months' chips: "November 2026 · ₦300,000.00 · overdue". */
export const earlierChipText = (e: { label: string; leftNgn: string; overdue: boolean }) =>
  `${e.label} · ${ngn(e.leftNgn)}${e.overdue ? ' · overdue' : ''}`
