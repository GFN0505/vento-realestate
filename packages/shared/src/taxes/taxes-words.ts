import { whtAuthorityLabel } from '../bills/bill-payment-words'
import { WHT_CATEGORY_LABELS, type WhtCategory } from '../bills/catalog'
import { companyTinLast4 } from '../bills/vendor-tax'
import type { NigerianState } from '../common/nigeria'
import { monthLabel, monthName } from '../ledger/month-lock'
import { dueDateText, moneyText } from '../payments/words'
import type { DueState } from './taxes-maths'

// The Taxes page's words (Finance slice 10 plan §1, §2, §7; ux-writing): refusals the API throws,
// the remittance toast, the due words and the entry's text, in one place so the sheet and the
// server say the same thing. Due days are passed in (rules are data): none is written here.

const ngn = (amount: string) => moneyText(amount, 'NGN')
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** "Nigeria Revenue Service", "Ogun State Internal Revenue Service", "FCT Internal Revenue Service". */
export function whtAuthorityName(authority: 'nrs' | 'state', state: NigerianState | null): string {
  if (authority === 'nrs' || !state) return 'Nigeria Revenue Service'
  return state === 'FCT'
    ? 'FCT Internal Revenue Service'
    : `${state} State Internal Revenue Service`
}

/** "December 2026", from the period's first day. */
export const periodLabel = (periodMonth: string): string => monthLabel(periodMonth)

/** "WHT-CN-0001": numbered per company (decision 0065). */
export const creditNoteRef = (n: number): string => `WHT-CN-${String(n).padStart(4, '0')}`

/** The toast: "December WHT to the NRS recorded · ₦892,000.00 · 2 credit notes ready". */
export function remittedNotice(
  periodMonth: string,
  authority: 'nrs' | 'state',
  state: NigerianState | null,
  amount: string,
  notes: number,
): string {
  const to = `the ${whtAuthorityLabel(authority, state)}`
  const ready = notes === 1 ? '1 credit note ready' : `${notes} credit notes ready`
  return `${monthName(periodMonth)} WHT to ${to} recorded · ${ngn(amount)} · ${ready}`
}

/** Rule 6. */
export const nothingToRemitMessage = (authorityLabel: string, periodMonth: string, on: string) =>
  `Nothing is left to remit to the ${authorityLabel} for ${periodLabel(periodMonth)} on or before ${dueDateText(on)}.`

/** Rule 7: a payment the remittance would cover has a reversal waiting. */
export const remitReversalWaitingMessage = (paidOn: string, bill: string, periodMonth: string) =>
  `A reversal of the ${dueDateText(paidOn)} payment on ${bill} is waiting for approval. Decide it before remitting ${monthName(periodMonth)}’s WHT.`

/** Rule 8. */
export const remitStaleMessage = (
  periodMonth: string,
  authorityLabel: string,
  amount: string,
  count: number,
) =>
  `${monthName(periodMonth)}’s WHT to the ${authorityLabel} changed since you opened it: ${ngn(amount)} from ${plural(count, 'payment')} now. Check and record again.`

/** Rule 3: before the period's first day. */
export const remitBeforePeriodMessage = (periodMonth: string) =>
  `Date it on or after ${dueDateText(periodMonth)}: ${monthName(periodMonth)}’s WHT can’t be remitted before ${monthName(periodMonth)}.`

/** Rule 5. */
export const remitReferenceMessage = (authorityLabel: string) =>
  `Add the ${authorityLabel} receipt reference.`

/** A company whose books haven't started has no ledger to post the remittance to. */
export const remitBooksNotStartedMessage = (company: string) =>
  `Start ${company}’s books first. A remittance posts to the ledger, so it waits for the opening balances.`

/** Rule 9. */
export const REMIT_KEY_REUSED_MESSAGE =
  'This was already used to record another remittance. Open Record remittance again.'

/** The remittance's entry: "WHT remittance · December 2026 · NRS · ref NRS-WHT-2027-01-0048817". */
export const whtRemittanceEntryDescription = (
  periodMonth: string,
  authorityLabel: string,
  reference: string,
) => `WHT remittance · ${periodLabel(periodMonth)} · ${authorityLabel} · ref ${reference}`

/** Each vendor's debit: "WHT December 2026", "WHT December 2026 · Ogun". */
export const whtRemittanceMemo = (periodMonth: string, state: NigerianState | null) =>
  state ? `WHT ${periodLabel(periodMonth)} · ${state}` : `WHT ${periodLabel(periodMonth)}`

/** Journals' source label: "WHT remittance · December 2026 · NRS". */
export const whtRemittanceSourceLabel = (periodMonth: string, authorityLabel: string) =>
  `WHT remittance · ${periodLabel(periodMonth)} · ${authorityLabel}`

/**
 * A vendor's TIN as Taxes shows it, from what the payment froze (`hasTaxId`, `last4`): a person's
 * as its last 4 (0041, 0081); a company's in full while its TIN on file still ends in those 4,
 * else as "••••0001" (removed or changed since). Never "No TIN" for a payment made with one.
 */
export function tinShown(p: {
  kind: 'company' | 'individual'
  hasTaxId: boolean
  companyTin: string | null
  last4: string | null
}): string {
  if (!p.hasTaxId) return 'No TIN'
  const tail = p.last4 ? `••••${p.last4}` : 'No TIN'
  if (p.kind === 'individual') return tail
  const now = p.companyTin?.trim()
  if (now && (!p.last4 || companyTinLast4(now) === p.last4)) return now
  return tail
}

/**
 * The period's badge: "Due 21 Jan 2027", "Due in 5 days", "Due today", "3 days overdue",
 * "Remitted 15 Jan 2027", "Remitted 4 days late". Without a due date, "No due date".
 */
export function whtDueWords(
  s: DueState,
  due: string | null,
  lastRemittedOn: string | null,
): string {
  switch (s.state) {
    case 'overdue':
      return `${plural(s.days ?? 0, 'day')} overdue`
    case 'due_soon':
      if (s.days === 0) return 'Due today'
      return `Due in ${plural(s.days ?? 0, 'day')}`
    case 'due':
      return due ? `Due ${dueDateText(due)}` : 'No due date'
    case 'remitted_late':
      return `Remitted ${plural(s.days ?? 0, 'day')} late`
    case 'remitted':
      return lastRemittedOn ? `Remitted ${dueDateText(lastRemittedOn)}` : 'Remitted'
  }
}

/** The bill line a credit note names: "Cement, 2,000 bags", "… and 2 more lines". */
export const creditNoteBillDescription = (first: string, more: number) =>
  more === 0 ? first : `${first} and ${plural(more, 'more line')}`

/** Rule 13: no due-date rule for the month after the period. */
export const whtDueRuleMissingMessage = (authority: 'nrs' | 'state', dueMonth: string) =>
  `No due-date rule for ${authority === 'nrs' ? 'NRS' : 'state'} WHT in ${periodLabel(dueMonth)}. Ask Vento Real Estate support.`

/** Rule 13: a due-date rule read isn't verified. */
export const WHT_DUE_UNVERIFIED_TEXT = 'Due dates aren’t confirmed by an accountant yet.'

/**
 * Decision 0085: a payment on a live remittance is never reversed. "Its ₦392,000.00 WHT was
 * remitted to the NRS on 15 Jan 2027 (ref …) and WHT-CN-0001 was issued, so this payment can’t
 * be reversed. If the remittance is wrong, reverse the remittance first."
 */
export function whtRemittedMessage(p: {
  wht: string
  authorityLabel: string
  remittedOn: string
  reference: string
  creditNote: string | null
}): string {
  const issued = p.creditNote ? ` and ${p.creditNote} was issued` : ''
  return `Its ${ngn(p.wht)} WHT was remitted to the ${p.authorityLabel} on ${dueDateText(p.remittedOn)} (ref ${p.reference})${issued}, so this payment can’t be reversed. If the remittance is wrong, reverse the remittance first.`
}

/**
 * Archiving a company with WHT still to remit: an archived company records no remittance, so the
 * tax would be stranded. "Victoria Gardens Dev. Ltd still has ₦892,000.00 of WHT to remit. Record
 * it in Finance → Taxes before archiving the company."
 */
export const whtUnremittedArchiveMessage = (company: string, amount: string) =>
  `${company} still has ${ngn(amount)} of WHT to remit. Record it in Finance → Taxes before archiving the company.`

/** Archiving a company while a remittance's reversal waits: it could never run after. */
export const whtReversalWaitingArchiveMessage = (company: string) =>
  `${company} has a WHT remittance reversal waiting for approval. Approve, reject or cancel it in Approvals before archiving the company.`

// Slice 10 PR 2: the credit note's PDF and email (plan §5; board WHTCreditNote).

/** Home's row: "Remit December WHT · ₦892,000.00 to the NRS". */
export const remitWhtRowLabel = (periodMonth: string, amount: string, authorityLabel: string) =>
  `Remit ${monthName(periodMonth)} WHT · ${ngn(amount)} to the ${authorityLabel}`

/** A note is emailed at most this many times a Lagos day (Email again included). */
export const CREDIT_NOTE_EMAILS_PER_DAY = 3

/** "2.0000" → "2%"; "7.5000" → "7.5%". Decimal text, never a float. */
export function whtRatePercent(rate: string): string {
  const [whole = '0', fraction = ''] = rate.split('.')
  const kept = fraction.replace(/0+$/, '')
  return `${whole}${kept ? `.${kept}` : ''}%`
}

/** "2% · supply of goods"; "4% · building construction · no TIN, doubled". */
export function creditNoteRateText(l: { rate: string; category: WhtCategory; doubled: boolean }) {
  const what = WHT_CATEGORY_LABELS[l.category].toLowerCase()
  return `${whtRatePercent(l.rate)} · ${what}${l.doubled ? ' · no TIN, doubled' : ''}`
}

/**
 * The closing sentence of a credit note (plan §7): Vento records the tax; the official credit is
 * the authority's, under the vendor's TIN.
 */
export const creditNoteClosing = (authorityName: string) =>
  `This note records tax deducted from the payment above and remitted to the ${authorityName}. The official credit is in the authority's records under your TIN.`

/** "Withholding tax credit notes from Victoria Gardens Dev. Ltd · December 2026". */
export function creditNoteEmailSubject(company: string, periodMonth: string, notes: number) {
  const what = notes === 1 ? 'Withholding tax credit note' : 'Withholding tax credit notes'
  return `${what} from ${company} · ${periodLabel(periodMonth)}`
}

/** Email credit notes' toast: "Emailing 2 credit notes · 1 vendor has no email address". */
export function emailCreditNotesNotice(c: {
  queued: number
  noEmail: number
  alreadySent: number
  /** The vendors behind `noEmail`: one vendor with many notes is said once. */
  noEmailVendors?: number
}) {
  const parts: string[] = []
  if (c.queued) parts.push(`Emailing ${plural(c.queued, 'credit note')}`)
  if (c.noEmail) {
    const vendors = c.noEmailVendors ?? c.noEmail
    parts.push(
      vendors === 1 ? '1 vendor has no email address' : `${vendors} vendors have no email address`,
    )
  }
  if (c.alreadySent) parts.push(`${plural(c.alreadySent, 'credit note')} already sent`)
  return parts.length ? parts.join(' · ') : 'No credit notes to email.'
}

/** A note emailed 3 times today. */
export const tooManyEmailsMessage = (number: string) =>
  `${number} was emailed ${CREDIT_NOTE_EMAILS_PER_DAY} times today. Try again tomorrow.`

// Slice 10 PR 4 (decision 0086): reversing a remittance, which cancels its credit notes.

/** "December 2026 WHT to the NRS, paid 15 Jan 2027": a remittance named in words. */
export const remittanceWords = (periodMonth: string, authorityLabel: string, paidOn: string) =>
  `${periodLabel(periodMonth)} WHT to the ${authorityLabel}, paid ${dueDateText(paidOn)}`

/** The request's title: "Reverse December 2026 WHT to the NRS, paid 15 Jan 2027". */
export const remittanceReversalTitle = (
  periodMonth: string,
  authorityLabel: string,
  paidOn: string,
) => `Reverse ${remittanceWords(periodMonth, authorityLabel, paidOn)}`

export const remittanceReversedMessage = (
  periodMonth: string,
  authorityLabel: string,
  paidOn: string,
) => `${remittanceWords(periodMonth, authorityLabel, paidOn)} is already reversed.`

export const remittanceReversalPendingMessage = (
  periodMonth: string,
  authorityLabel: string,
  paidOn: string,
) =>
  `A reversal of ${remittanceWords(periodMonth, authorityLabel, paidOn)} is already waiting for approval. See the request.`

/** An account on the remittance's entry was archived or switched off: the mirror can't post. */
export const remittanceAccountOffMessage = (account: string, company: string) =>
  `${account} is archived or switched off for ${company}, so this remittance can’t be reversed. Switch it back on, then ask again.`

/** The approval found the asker no longer has the remittance's company. */
export const remittanceReversalScopeMessage = (company: string) =>
  `You no longer have ${company}, so this reversal can’t run. Ask someone who does.`

/** Whoever recorded the remittance sees this instead of Approve. */
export const REMITTANCE_RECORDER_EXCLUDED =
  'You recorded this remittance, so someone else approves its reversal.'

/** A reversed remittance's credit notes are never emailed again. */
export const remittanceReversedEmailMessage = (periodMonth: string, authorityLabel: string) =>
  `${periodLabel(periodMonth)} WHT to the ${authorityLabel} was reversed, so its credit notes are cancelled and can’t be emailed.`

/** The mirror's description: "Reversal of WHT remittance · December 2026 · NRS · ref …". */
export const whtRemittanceReversalEntryDescription = (
  periodMonth: string,
  authorityLabel: string,
  reference: string,
) => `Reversal of ${whtRemittanceEntryDescription(periodMonth, authorityLabel, reference)}`

/** "WHT-CN-0001 to WHT-CN-0002 are cancelled; 2 were emailed and their vendors are told". */
export function creditNotesCancelledText(c: {
  first: string
  last: string
  count: number
  emailed: number
}) {
  const which = c.count === 1 ? `${c.first} is cancelled` : `${c.first} to ${c.last} are cancelled`
  if (c.emailed === 0) return `${which}; none was emailed`
  const told =
    c.emailed === 1
      ? '1 was emailed and its vendor is told'
      : `${c.emailed} were emailed and their vendors are told`
  return `${which}; ${told}`
}

/** The approver's toast: "December WHT to the NRS reversed · JE-0251 reverses JE-0240 · 2 credit notes cancelled". */
export function remittanceReversedNotice(
  periodMonth: string,
  authorityLabel: string,
  mirror: string,
  entry: string,
  notes: number,
  untold = 0,
) {
  // A vendor emailed a note whose email address has since been removed can't hear of it.
  const unreached =
    untold > 0
      ? ` · ${plural(untold, 'vendor')} couldn’t be told: no email address on file now`
      : ''
  return `${monthName(periodMonth)} WHT to the ${authorityLabel} reversed · ${mirror} reverses ${entry} · ${plural(notes, 'credit note')} cancelled${unreached}`
}

/** "Withholding tax credit note WHT-CN-0001 cancelled · Victoria Gardens Dev. Ltd". */
export function creditNoteCancelledSubject(company: string, numbers: readonly string[]) {
  const what =
    numbers.length === 1
      ? `Withholding tax credit note ${numbers[0]} cancelled`
      : 'Withholding tax credit notes cancelled'
  return `${what} · ${company}`
}
