import { Decimal } from '../common/decimal'
import type { NigerianState } from '../common/nigeria'
import { dueDateText, moneyText } from '../payments/words'
import { WHT_CATEGORY_LABELS, type WhtCategory } from './catalog'

// A bill payment's words (Finance slice 9 plan §1, §2, §7; ux-writing): the refusals the API
// throws, the preview's notes and the entry's memos, in one place so the sheet and the server say
// the same thing. Figures are always passed in (rules are data): no rate or limit is written here.

const ngn = (amount: string) => moneyText(amount, 'NGN')
/** "BUA Distributors Ltd’s", "Lagos Services’": a name's possessive, with the curly apostrophe. */
const owns = (name: string): string => (/s$/i.test(name) ? `${name}’` : `${name}’s`)
/** "2.0000" → "2%", "7.5000" → "7.5%". */
export const ratePercentText = (rate: string): string => `${new Decimal(rate).toString()}%`
const category = (c: WhtCategory) => WHT_CATEGORY_LABELS[c].toLowerCase()

/** "NRS", "Ogun State IRS", "FCT IRS": who the WHT is owed to. */
export function whtAuthorityLabel(authority: 'nrs' | 'state', state: NigerianState | null): string {
  if (authority === 'nrs' || !state) return 'NRS'
  return state === 'FCT' ? 'FCT IRS' : `${state} State IRS`
}

/** "WHT 2% · supply of goods: ₦392,000.00 kept back". */
export const whtKeptBackText = (rate: string, c: WhtCategory, amount: string): string =>
  `WHT ${ratePercentText(rate)} · ${category(c)}: ${ngn(amount)} kept back`

/**
 * The entry's WHT memo: "WHT 4% · building construction · Ogun · no TIN, doubled", with the rate
 * actually kept back. A no-TIN multiplier other than 2 reads "no TIN, × 1.5"; 1 says nothing.
 */
export function whtMemo(p: {
  rate: string
  category: WhtCategory
  state: NigerianState | null
  multiplier: string
}): string {
  const parts = [`WHT ${ratePercentText(p.rate)}`, category(p.category)]
  if (p.state) parts.push(p.state)
  const m = new Decimal(p.multiplier)
  if (m.eq(2)) parts.push('no TIN, doubled')
  else if (!m.eq(1)) parts.push(`no TIN, × ${m.toString()}`)
  return parts.join(' · ')
}

/** "Payment on BILL-0001 · BUA Distributors Ltd · ref 0045219877". */
export function billPaymentEntryDescription(bill: string, vendor: string, ref: string | null) {
  return [`Payment on ${bill}`, vendor, ...(ref ? [`ref ${ref}`] : [])].join(' · ')
}

/** Journals' source label for a payment's entry. */
export const billPaymentSourceLabel = (bill: string): string => `Payment on ${bill}`

/**
 * The toast after a payment that settles the bill: "BILL-0001 paid · ₦392,000.00 WHT kept back
 * for the NRS", and with Taxes (Finance slice 10) the period's due date, ", due 21 Jan 2027".
 */
export function billPaidNotice(
  bill: string,
  wht: string,
  authorities: readonly string[],
  dueOn: string | null = null,
): string {
  if (new Decimal(wht).isZero()) return `${bill} paid · no WHT kept back`
  const to = authorities.length === 1 ? `the ${authorities[0]}` : 'the tax offices'
  const due = dueOn ? `, due ${dueDateText(dueOn)}` : ''
  return `${bill} paid · ${ngn(wht)} WHT kept back for ${to}${due}`
}

/** "BILL-0002 part paid · ₦13,437,500.00 left". */
export const billPartPaidNotice = (bill: string, left: string): string =>
  `${bill} part paid · ${ngn(left)} left`

/** Rule 3. */
export const overOutstandingMessage = (left: string, bill: string): string =>
  `Only ${ngn(left)} is left to pay on ${bill}.`

export const SETTLE_ZERO_MESSAGE = 'Enter an amount above 0.'

/** Rule 4. */
export const paidBeforeBillMessage = (billDate: string, bill: string): string =>
  `Date it on or after ${dueDateText(billDate)}, when ${bill} was booked.`

/** Rule 1: a draft, waiting or paid bill. */
export function billNotPayableMessage(bill: string, status: string): string {
  if (status === 'paid') return `${bill} is paid in full.`
  return `${bill} isn’t approved yet, so it can’t be paid.`
}

/** Rule 12. */
export const billPayStaleMessage = (bill: string): string =>
  `${bill} changed since you opened it. Check the amount and pay again.`

/** Rule 9. */
export const whtStateMissingMessage = (person: string): string =>
  `Add ${owns(person)} state of residence first. WHT from a person goes to their state’s tax office.`

/** Rule 10. */
export const BANK_NOT_POSITIVE_MESSAGE =
  'WHT takes all of this payment, so nothing would leave the bank. Check the amount.'

/** Rule 11. */
export const PAYMENT_KEY_REUSED_MESSAGE =
  'This was already used to record another payment. Open Record payment again.'

/** Rule 5. */
export const payAccountUnavailableMessage = (company: string): string =>
  `Pick one of ${owns(company)} NGN bank accounts.`

/** Rule 5 (amber, allowed): the ledger can be behind the bank. */
export const overBalanceText = (balance: string, account: string): string =>
  new Decimal(balance).lte(0)
    ? `The books show ${account} at ${ngn(balance)}.`
    : `More than the ${ngn(balance)} the books show in ${account}.`

/**
 * How the preview's notes that warn begin (no tax ID, crossing the limit): the sheet shows those in
 * amber, the rest muted. The words below start with these.
 */
export const WHT_WARNING_NOTE_OPENINGS = [
  'No TIN:',
  'No tax ID:',
  'This takes payments to',
] as const

/** The no-TIN note: a company's TIN, a person's NIN or Tax ID. */
export function noTinWords(vendor: string, kind: 'company' | 'individual', rate: string | null) {
  const what = kind === 'company' ? 'TIN' : 'NIN or Tax ID'
  const head = kind === 'company' ? 'No TIN:' : 'No tax ID:'
  const tail = rate ? ` to withhold ${ratePercentText(rate)}` : ''
  return `${head} WHT doubled. Add ${owns(vendor)} ${what}${tail}.`
}

/** True for a note that warns (amber), from its opening. */
export const whtNoteWarns = (note: string): boolean =>
  WHT_WARNING_NOTE_OPENINGS.some((opening) => note.startsWith(opening))

/** 0083 (b): a vendor that declared itself a small company, with a tax ID, from the rule's day. */
export const smallSupplierWords = (vendor: string): string =>
  `${vendor} declared itself a small company: no WHT.`

/** 0083 (a): the paying company is small and the month stays within the limit. */
export const smallPayerWords = (p: {
  company: string
  vendor: string
  limit: string
  soFar: string
}): string =>
  `${p.company} is a small company: no WHT while this month’s payments to ${p.vendor} stay within ${ngn(p.limit)} (${ngn(p.soFar)} so far).`

/** 0083 (a), Q4: the payment that crosses the limit carries WHT in full. */
export const crossesLimitWords = (vendor: string, limit: string): string =>
  `This takes payments to ${vendor} past ${ngn(limit)} this month, so WHT applies from this payment.`

/** Vendor tax details beside *Declared a small company*: from the rule's first day. */
export const smallSupplierRuleText = (from: string): string =>
  `From ${dueDateText(from)}, no WHT on payments to them while they have a TIN`

export const DECLARED_ON_REQUIRED_MESSAGE = 'Add the day they declared themselves a small company.'
export const DECLARED_ON_FUTURE_MESSAGE = 'Pick today or an earlier date.'

/** Decision 0083: the small-company exemption is for companies; a person is never one. */
export const SMALL_COMPANY_ONLY_MESSAGE =
  'Only a company can be declared a small company. Untick it for a person.'

/** Rule 2 (decision 0082). */
export const billPayVoidPendingMessage = (bill: string): string =>
  `A void of ${bill} is waiting for approval. It can’t be paid until the void is rejected or cancelled.`

/** Rule 1. */
export const billPayVoidMessage = (bill: string): string => `${bill} is void.`

// Reversing a payment (Finance slice 9 PR 3, decision 0084) -----------------------------------

/** The request's title: "Reverse the 20 Dec 2026 payment on BILL-0001 · BUA Distributors Ltd". */
export const paymentReversalTitle = (bill: string, vendor: string, paidOn: string): string =>
  `Reverse the ${dueDateText(paidOn)} payment on ${bill} · ${vendor}`

export const paymentReversedMessage = (bill: string, paidOn: string): string =>
  `The ${dueDateText(paidOn)} payment on ${bill} is already reversed.`

export const reversalPendingMessage = (bill: string, paidOn: string): string =>
  `A reversal of the ${dueDateText(paidOn)} payment on ${bill} is already waiting for approval. See the request on the bill.`

/** The approval found the bill or payment moved on since it was asked (StaleError's note). */
export const reversalChangedMessage = (bill: string): string =>
  `${bill} changed after this reversal was asked. Check the bill and ask again.`

/** The approval found the asker no longer has the payment's company. */
export const reversalScopeMessage = (company: string): string =>
  `You no longer have ${company}, so this reversal can’t run. Ask someone who does.`

/** An account on the payment's entry was archived or switched off: the mirror can't post to it. */
export const reversalAccountOffMessage = (bill: string, account: string, company: string): string =>
  `${account} is archived or switched off for ${company}, so the payment on ${bill} can’t be reversed. Switch it back on, then ask again.`

/** Whoever recorded the payment sees this instead of Approve. */
export const REVERSAL_RECORDER_EXCLUDED =
  'You recorded this payment, so someone else approves its reversal.'

/** The approver's toast: "Payment on BILL-0001 reversed · JE-0231 reverses JE-0224". */
/** A payment's request key sent again after its reversal: nothing is paid twice. */
export const replayedReversedNotice = (bill: string, reversedOn: string): string =>
  `This payment on ${bill} was reversed on ${dueDateText(reversedOn)}. Nothing was paid again.`

export const paymentReversedNotice = (bill: string, mirror: string, entry: string): string =>
  `Payment on ${bill} reversed · ${mirror} reverses ${entry}`

/** The mirror's description: "Reversal of payment on BILL-0001 · BUA Distributors Ltd · ref 0045219877". */
export function billPaymentReversalEntryDescription(
  bill: string,
  vendor: string,
  ref: string | null,
): string {
  return [`Reversal of payment on ${bill}`, vendor, ...(ref ? [`ref ${ref}`] : [])].join(' · ')
}
