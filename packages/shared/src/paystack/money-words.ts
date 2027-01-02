import { Decimal } from '../common/decimal'
import { MONTHS } from '../common/nigeria'
import { type Currency, currency as knownCurrency } from '../common/schemas'
import { dueDateText, moneyText } from '../payments/words'
import type { SubscriptionStatus } from '../sales/catalog'
import type { UnmatchedReason } from './money-schema'
import { PAYSTACK_PAUSED_WORDS } from './switches'

// Finance slice 12 (plan §4 "Errors", §7): the words Unmatched money in, the Paystack card, the
// sale page and the API's refusals share. "Company", never "entity" (decision 0018). Slice 13
// resolves the queue, so each row says where the money sits until it's matched.

/** Who recorded a Paystack receipt, on the receipt page, its PDF and its audit trail. */
export const RECORDED_BY_PAYSTACK = 'Paystack'

/** The chip on each row and the filter. */
export const UNMATCHED_REASON_LABELS: Readonly<Record<UnmatchedReason, string>> = {
  unknown_account: 'Unknown account',
  not_from_vento: 'Not from a payment link',
  currency_not_ngn: 'Not in naira',
  amount_differs: 'Amount differs',
  checkout_mismatch: 'Payment link differs',
  no_open_sale: 'No open sale',
  sale_closed: 'Sale closed',
  books_locked: 'Month locked',
  before_books_start: 'Before the books start',
  receipt_reversed: 'Receipt reversed',
}

/** What a row's words are worked out from. */
export type UnmatchedFacts = {
  reason: UnmatchedReason
  receivedOn: string
  amount: string
  /** Any ISO 4217 code Paystack took. */
  currency: string
  buyerName: string | null
  /** "SUB-0098", with its status and the day it ended when it did. */
  sale: { number: string; status: SubscriptionStatus; endedOn: string | null } | null
  /** The day its suspense entry is dated, once posted. */
  postedOn: string | null
  /**
   * Paid on or before the books' start: the cash is in the opening balances already, so it has no
   * suspense entry (a `covered` link). Absent: false.
   */
  inOpening?: boolean
  /** "RCT-0207": the reversed receipt a `receipt_reversed` row came from. */
  reversedReceipt?: string | null
}

/** "$100.00", or "GHS 1,000.00" for a currency Vento Real Estate keeps no books in. */
export function paidText(amount: string, code: string): string {
  const known = knownCurrency.safeParse(code)
  if (known.success) return moneyText(amount, known.data)
  return `${code} ${moneyText(amount, 'NGN').replace(/^\D+/, '')}`
}

const HELD = "It's held in suspense until it's matched to a sale."

const OPENING =
  "It's in the opening balances already, so nothing is held in suspense. Match it to the right sale."

/** Held in suspense until it's matched, or already inside the opening balances. */
const held = (f: UnmatchedFacts) => (f.inOpening ? OPENING : HELD)

const monthOf = (iso: string) =>
  `${MONTHS[Number(iso.slice(5, 7)) - 1] ?? iso.slice(5, 7)} ${iso.slice(0, 4)}`

const SALE_ENDED: Partial<Record<SubscriptionStatus, string>> = {
  cancelled: 'was cancelled',
  defaulted: 'was ended for default',
  lapsed: 'lapsed',
}

function saleWords(f: UnmatchedFacts): string {
  if (!f.sale) return 'The sale no longer takes payments'
  const ended = SALE_ENDED[f.sale.status]
  return ended ? `${f.sale.number} ${ended}` : `${f.sale.number} no longer takes payments`
}

/** "SUB-0098 was cancelled", "October 2026 is locked": the row's reason in a line. */
export function unmatchedReasonWords(f: UnmatchedFacts): string {
  switch (f.reason) {
    case 'unknown_account':
      return "Paid into an account that isn't a buyer's"
    case 'not_from_vento':
      return 'Card payment not started from a payment link'
    case 'currency_not_ngn':
      return `Paid in ${f.currency}`
    case 'amount_differs':
      return 'Paystack confirmed a different amount'
    case 'checkout_mismatch':
      return "The payment link and Paystack's details don't match"
    case 'no_open_sale':
      return `${f.buyerName ?? 'The buyer'} has no open sale`
    case 'sale_closed':
      return saleWords(f)
    case 'books_locked':
      return `${monthOf(f.receivedOn)} is locked`
    case 'before_books_start':
      return 'Paid before the books start'
    case 'receipt_reversed':
      return `${f.reversedReceipt ?? 'Its receipt'} was reversed`
  }
}

const heldFrom = (postedOn: string | null, once: string) =>
  postedOn
    ? `It's held in suspense from ${dueDateText(postedOn)}.`
    : `It's held in suspense ${once}.`

/** What happens to it now and what Finance can do (plan §7 "Detail"). */
export function unmatchedWhatToDo(f: UnmatchedFacts): string {
  switch (f.reason) {
    case 'unknown_account':
      return `Paystack received this into an account that isn't one of your buyers' own accounts. ${held(f)}`
    case 'not_from_vento':
      return `This card payment didn't start from a Vento Real Estate payment link, so it names no sale. ${held(f)}`
    case 'currency_not_ngn':
      return `Paystack took ${paidText(f.amount, f.currency)}. Vento Real Estate takes naira only through Paystack. Refund it in Paystack, then close it here.`
    case 'amount_differs':
      return `Paystack confirmed a different amount from the one asked for, so nothing was guessed. Check it in Paystack. ${held(f)}`
    case 'checkout_mismatch':
      return `This payment's reference and the payment link Paystack names don't match, so nothing was guessed. Check it in Paystack. ${held(f)}`
    case 'no_open_sale':
      return `${f.buyerName ?? 'The buyer'} has no open sale in this company to take it. ${held(f)}`
    case 'sale_closed': {
      const when = f.sale?.endedOn ? ` on ${dueDateText(f.sale.endedOn)}` : ''
      const head =
        f.sale && SALE_ENDED[f.sale.status] ? `${saleWords(f)}${when}.` : `${saleWords(f)}.`
      return f.inOpening
        ? `${head} ${OPENING}`
        : `${head} It's held in suspense until it's matched to another sale.`
    }
    case 'books_locked':
      return `Paid on ${dueDateText(f.receivedOn)}, and ${monthOf(f.receivedOn)} is locked. ${heldFrom(f.postedOn, 'once the books take it')}`
    case 'before_books_start':
      return `Paid on ${dueDateText(f.receivedOn)}, on or before the day the books start, so it belongs in the opening balances, not suspense. Match it to the right sale.`
    case 'receipt_reversed': {
      const where = f.inOpening ? "It's inside the opening balances." : "It's held in suspense."
      return `${f.reversedReceipt ?? 'Its receipt'} was reversed, so the money Paystack took is back here. ${where} Match it to the right sale.`
    }
  }
}

/** CONFLICT `no_virtual_account`. */
export const noVirtualAccountMessage = (buyer: string, company: string) =>
  `${buyer} has no account at Paystack for ${company}.`

/** CONFLICT `requery_too_soon`: "Try again at 14:32." (Lagos time). */
export const requeryTooSoonMessage = (time: string) =>
  `Paystack can be asked once every 10 minutes. Try again at ${time}.`

/** CONFLICT `not_connected`. */
export const notConnectedMessage = (company: string) => `${company} isn't connected to Paystack.`

/** CONFLICT `nothing_to_retry` on the card's Try again. */
export const PAYSTACK_NO_PAYMENT_TO_RETRY_MESSAGE = 'Every payment has been checked with Paystack.'

/** BAD_REQUEST `date_in_future` on Check for a missed transfer. */
export const PAID_ON_FUTURE_MESSAGE = 'Pick today or an earlier date.'

/** BAD_REQUEST `date_before_sale`. */
export const paidOnBeforeSaleMessage = (sale: string, subscribedOn: string) =>
  `That date is before ${sale} was created (${dueDateText(subscribedOn)}).`

/** Requery asked. */
export const REQUERY_ASKED_MESSAGE =
  'Paystack is checking. A transfer it finds becomes a receipt within a few minutes.'

/** Requery found it in the stored events: "Found it: RCT-0211 recorded." */
export const requeryFoundMessage = (numbers: readonly string[]) =>
  `Found it: ${numbers.join(', ')} recorded.`

/** Why a sale has no card payment link (CONFLICT `link_unavailable`, and the sale page's line). */
export const PAY_LINK_WHY = {
  noEmail: (buyer: string) => `No email for ${buyer}, so card links can't be sent.`,
  notNaira: (sale: string, currency: Currency) =>
    `${sale} is in ${currency}. Card links take naira only.`,
  ended: (sale: string) => `${sale} no longer takes payments.`,
  paid: (sale: string) => `Nothing is left to pay on ${sale}.`,
  notConnected: notConnectedMessage,
  testMode: (company: string) =>
    `${company} is connected to Paystack in test mode, so card links aren't sent to buyers.`,
  /** Vento Real Estate's console has Paystack off for everyone or for this company (B6). */
  paused: PAYSTACK_PAUSED_WORDS.noCard,
} as const

/** The card's rose line: "2 payments couldn't be checked with Paystack". */
export const stuckPaymentsMessage = (n: number) =>
  `${n} ${n === 1 ? 'payment' : 'payments'} couldn't be checked with Paystack`

/**
 * Finance Home's queue item: "2 payments in Unmatched money in · ₦3,100,000.00". A queue of
 * foreign money only has no naira sum, so the line stops at the count.
 */
export function unmatchedQueueMessage(n: number, naira: string): string {
  const count = `${n} ${n === 1 ? 'payment' : 'payments'} in Unmatched money in`
  return new Decimal(naira).gt(0) ? `${count} · ${moneyText(naira, 'NGN')}` : count
}

/** Journals' source label for a queue row's suspense entry: "Unmatched money in · ref T7c1…". */
export const unmatchedSourceLabel = (reference: string | null) =>
  reference ? `Unmatched money in · ref ${shortReference(reference)}` : 'Unmatched money in'

/** A long Paystack reference cut for a line: the first 12 characters and "…". */
export const shortReference = (reference: string) =>
  reference.length > 14 ? `${reference.slice(0, 12)}…` : reference
