import { Decimal } from '../common/decimal'
import { dueDateText, moneyText } from '../payments/words'
import { paidText, shortReference } from './money-words'
import { NOTE_MAX, NOTE_MIN, type SettlementCheck } from './settlement-schema'

// Finance slice 13 (plan §4 "Errors", §7): the words Paystack settlements, the card, Journals and
// the API's refusals share. "Company", never "entity" (decision 0018). A settlement that doesn't
// add up is flagged, never plugged (decision 0092): the words say what Paystack paid and how far
// it is from the payments, and what to do.

/** The chip on each settlement row. */
export const SETTLEMENT_CHECK_LABELS: Readonly<Record<SettlementCheck, string>> = {
  agrees: 'Adds up',
  differs: "Doesn't add up",
  deducted: 'Deduction taken',
  unknown: 'Unknown payments',
  not_naira: 'Not in naira',
}

export type SettlementFacts = {
  check: SettlementCheck
  /** What Paystack paid (effective) less expected; minus the deduction on `deducted`. */
  difference: string
  /** Paystack's code for the payout's currency; null when the card doesn't know it. */
  currency: string | null
  /** Paystack's deductions, when it took any. */
  deductions?: string | null
  unknownCount?: number
}

/** "adds up", "₦2,000.00 short of its payments", "₦500.00 more than its payments" … */
export function settlementCheckWords(f: SettlementFacts): string {
  switch (f.check) {
    case 'agrees':
      return 'adds up'
    case 'differs': {
      const d = new Decimal(f.difference)
      const by = moneyText(d.abs(), 'NGN')
      return d.isNegative() ? `${by} short of its payments` : `${by} more than its payments`
    }
    case 'deducted':
      return f.deductions && new Decimal(f.deductions).gt(0)
        ? `${moneyText(f.deductions, 'NGN')} deducted by Paystack`
        : 'Paystack took a deduction'
    case 'unknown': {
      const n = f.unknownCount ?? 0
      // The card's flag carries no count.
      if (n === 0) return 'payments Paystack couldn’t confirm'
      return n === 1
        ? '1 payment Paystack couldn’t confirm'
        : `${n} payments Paystack couldn’t confirm`
    }
    case 'not_naira':
      return f.currency && f.currency !== 'NGN'
        ? `paid in ${f.currency}, not posted`
        : 'not paid in naira, not posted'
  }
}

/** The card's line once a settlement is stored: "Last settlement 2 Jan · ₦6,968,167.00 · adds up". */
export function lastSettlementText(
  settledOn: string,
  paid: string,
  f: SettlementFacts,
  /** The check's words when the facts can't say them (the card has no difference for it). */
  words: string = settlementCheckWords(f),
): string {
  const day = dueDateText(settledOn).replace(/ \d{4}$/, '')
  // A payout in another currency (or one whose currency isn't known) is never shown in naira.
  const amount = f.currency ? paidText(paid, f.currency) : null
  return amount
    ? `Last settlement ${day} · ${amount} · ${words}`
    : `Last settlement ${day} · ${words}`
}

/** The card before any settlement: "Settlements read 06:02 today" is the web's, from `readAt`. */
export const NO_SETTLEMENTS_YET =
  'No settlements yet. Paystack usually pays out the next working day.'

/**
 * The card's rose line: "Settlement on 14 Jan 2027 is ₦2,000.00 short of its payments. Check it
 * in Paystack." Each check reads as a sentence of its own.
 */
export function flaggedSettlementMessage(settledOn: string, f: SettlementFacts): string {
  const on = dueDateText(settledOn)
  switch (f.check) {
    case 'agrees':
      return `Settlement on ${on} adds up.`
    case 'differs':
      return `Settlement on ${on} is ${settlementCheckWords(f)}. Check it in Paystack.`
    case 'deducted':
      return `Paystack took ${f.deductions && new Decimal(f.deductions).gt(0) ? moneyText(f.deductions, 'NGN') : 'a deduction'} from the settlement on ${on}. Check it in Paystack.`
    case 'unknown':
      return `Settlement on ${on} has ${settlementCheckWords(f)}. Check it in Paystack.`
    case 'not_naira':
      return `Settlement on ${on} was ${settlementCheckWords(f)}. Check it in Paystack.`
  }
}

/** The card when reads fail: "Paystack's settlements couldn't be read since 2 Jan 2027". */
export const settlementsFailingMessage = (since: string | null) =>
  since
    ? `Paystack's settlements couldn't be read since ${dueDateText(since)}`
    : "Paystack's settlements couldn't be read"

/** **Read settlements now** done: the toast. */
export const SETTLEMENTS_ASKED_MESSAGE = 'Asked Paystack for its settlements'

/** TOO_MANY_REQUESTS on Read settlements now: "Paystack was asked at 06:02. Try again at 06:12." */
export const settlementsTooSoonMessage = (askedAt: string, retryAt: string) =>
  `Paystack was asked at ${askedAt}. Try again at ${retryAt}.`

/** CONFLICT `nothing_to_explain`: an `agrees` settlement needs no note. */
export const NOTHING_TO_EXPLAIN_MESSAGE = 'This settlement adds up, so there is nothing to explain.'

/** CONFLICT `already_explained`: "Aisha Bello explained this on 15 Jan 2027." */
export const alreadyExplainedMessage = (by: string, on: string) =>
  `${by} explained this on ${dueDateText(on)}.`

/** Mark explained done. */
export const SETTLEMENT_EXPLAINED_MESSAGE = 'Settlement marked explained'

/** The note field's hint. */
export const NOTE_HINT = `${NOTE_MIN} to ${NOTE_MAX} characters. Don't type a buyer's personal details.`

/** Journals' source label for a fee: "Paystack fee · ref T7c1…". */
export const paystackFeeSourceLabel = (reference: string | null) =>
  reference ? `Paystack fee · ref ${shortReference(reference)}` : 'Paystack fee'

/** Journals' source label for a payout: "Paystack settlement · 2 Jan 2027". */
export const paystackSettlementSourceLabel = (settledOn: string | null) =>
  settledOn ? `Paystack settlement · ${dueDateText(settledOn)}` : 'Paystack settlement'

// --- Resolving Unmatched money in (PR 2) --------------------------------------------------------

/** CONFLICT `unmatched_not_open`: "Aisha Bello matched this to SUB-0142 at 14:02." */
export const unmatchedNotOpenMessage = (by: string, sale: string | null, at: string) =>
  sale ? `${by} matched this to ${sale} at ${at}.` : `${by} closed this at ${at}.`

/** CONFLICT `unmatched_not_open` on a row a journal cleared (slice 14): "… cleared this with JE-0263 at 14:02." */
export const unmatchedClearedMessage = (by: string, journal: string, at: string) =>
  `${by} cleared this with ${journal} at ${at}.`

/** CONFLICT `currency_not_ngn` on matching foreign money. */
export const MATCH_NOT_NAIRA_MESSAGE =
  'Vento Real Estate takes naira only through Paystack. Refund it in Paystack, then close it here.'

/** CONFLICT `close_naira`: only foreign money is closed without a receipt. */
export const CLOSE_NAIRA_MESSAGE =
  'Naira in Unmatched money in is matched to a sale, not closed. Match it, or leave a note for later.'
