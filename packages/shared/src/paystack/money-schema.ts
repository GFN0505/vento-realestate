import { z } from 'zod'
import { id, isoDate, paginated, paginationInput } from '../common/schemas'
import { paystackSettlementsLine } from './settlement-schema'

// Finance slice 12 (plan §4; decisions 0089, 0090): Paystack money. A verified transaction becomes
// receipts (one per sale reached) or one row in Unmatched money in, never a guess. The whole of
// the slice's contract is here from PR 1, so the web builds against it while the API lands.

/** Why Vento Real Estate couldn't place Paystack money for certain (plan §2 rules 5–7). */
export const UNMATCHED_REASONS = [
  'unknown_account',
  'not_from_vento',
  'currency_not_ngn',
  'amount_differs',
  'checkout_mismatch',
  'no_open_sale',
  'sale_closed',
  'books_locked',
  'before_books_start',
  /**
   * Finance slice 13 (owner, 31 Dec 2026): a receipt Paystack made was reversed, so its money is
   * back here to be matched to the right sale.
   */
  'receipt_reversed',
] as const
export const unmatchedReason = z.enum(UNMATCHED_REASONS)
export type UnmatchedReason = z.infer<typeof unmatchedReason>

/**
 * `open` in slice 12; slice 13 resolves (Match and issue receipt) or dismisses (foreign, closed);
 * slice 14 (decision 0095) clears it with a posted journal (Not buyer money → Clear with a
 * journal), and the journal's reversal opens it again.
 */
export const UNMATCHED_STATUSES = ['open', 'resolved', 'dismissed', 'cleared'] as const
export const unmatchedStatus = z.enum(UNMATCHED_STATUSES)
export type UnmatchedStatus = z.infer<typeof unmatchedStatus>
export const UNMATCHED_SOURCES = ['paystack'] as const

/** What became of a verified Paystack transaction. */
export const PAYSTACK_TRANSACTION_OUTCOMES = ['receipted', 'queued'] as const
export type PaystackTransactionOutcome = (typeof PAYSTACK_TRANSACTION_OUTCOMES)[number]

const amount = z.string().regex(/^\d{1,14}\.\d{2}$/)

/** Any ISO 4217 code: Paystack can take currencies Vento Real Estate keeps no books in (GHS…). */
const paidCurrency = z.string().regex(/^[A-Z]{3}$/)

export const unmatchedInput = paginationInput.extend({
  entityId: id.optional(),
  reason: unmatchedReason.optional(),
  /** Finance slice 13: *Open* (the queue), *Matched* or *Closed*. */
  status: unmatchedStatus.default('open'),
  /** Finance slice 13: the rows naming one sale (the match panel's "from the sale page"). */
  subscriptionId: id.optional(),
})

/** Who did something to a row, and when: a person's name, never an id. */
const byAt = z.object({ by: z.string(), at: z.iso.datetime() })

export const unmatchedRow = z.object({
  id,
  company: z.object({ id, name: z.string() }),
  receivedOn: isoDate,
  amount,
  currency: paidCurrency,
  reason: unmatchedReason,
  /** "SUB-0098 was cancelled", "October 2026 is locked". */
  reasonWords: z.string(),
  /** The sender's name as Paystack gave it; null when it gave none or it was scrubbed. */
  payer: z.string().nullable(),
  /** Paystack's channel: `dedicated_nuban`, `card`, `bank_transfer`, `ussd` … */
  channel: z.string(),
  reference: z.string(),
  buyer: z.object({ id, name: z.string() }).nullable(),
  sale: z.object({ id, number: z.string() }).nullable(),
  // Finance slice 13 (decision 0093).
  status: unmatchedStatus,
  /** **Leave for later**'s note: "Left for later by Aisha Bello · 2 Jan: …". */
  left: byAt.extend({ note: z.string() }).nullable(),
  /** Matched: the receipt it became. Cleared again when that receipt is reversed. */
  resolved: byAt.extend({ receipt: z.object({ id, number: z.string() }) }).nullable(),
  /** Closed as refunded in Paystack (foreign money only), with its note. */
  closed: byAt.extend({ note: z.string() }).nullable(),
  /** Finance slice 14: cleared by a posted journal (Not buyer money), with its JE number. */
  cleared: byAt.extend({ journal: z.object({ id, number: z.string() }) }).nullable(),
  /** Finance slice 14: the live journal that would clear it (a draft, or waiting for approval). */
  clearing: z.object({ draftId: id, waiting: z.boolean(), by: z.string() }).nullable(),
})
export type UnmatchedRow = z.infer<typeof unmatchedRow>

/** Oldest first; `total` is the chip's count and `naira` the header's sum of the naira rows. */
export const unmatchedList = paginated(unmatchedRow).extend({ naira: amount })
export type UnmatchedList = z.infer<typeof unmatchedList>

export const unmatchedItemInput = z.strictObject({ id })

export const unmatchedItem = unmatchedRow.extend({
  paidAt: z.iso.datetime(),
  narration: z.string().nullable(),
  /** What happens to it and what Finance can do now (plan §7). */
  whatToDo: z.string(),
  /** Its suspense entry, once the books have taken it. */
  posted: z.object({ entryId: id }).nullable(),
})
export type UnmatchedItem = z.infer<typeof unmatchedItem>

/** Copy payment link (PR 2): the sale's link, or why it has none. */
export const payLinkInput = z.strictObject({ subscriptionId: id })
export const payLinkOutput = z.union([
  z.object({ url: z.string().url() }),
  z.object({ url: z.null(), why: z.string() }),
])
export type PayLinkOutput = z.infer<typeof payLinkOutput>

/** Check for a missed transfer (PR 2): the day the buyer says they paid (Lagos). */
export const requeryInput = z.strictObject({ subscriptionId: id, paidOn: isoDate })
export const requeryOutput = z.discriminatedUnion('status', [
  z.object({ status: z.literal('asked') }),
  z.object({
    status: z.literal('found'),
    receipts: z.array(z.object({ id, number: z.string() })).min(1),
  }),
])
export type RequeryOutput = z.infer<typeof requeryOutput>

/** Try again on the Paystack card: the company's payments that couldn't be checked. */
export const retryEventsInput = z.strictObject({ entityId: id })
export const retryEventsOutput = z.object({ queued: z.number().int().min(1) })

/** The Paystack card's *Payments* line (plan §7 "Integrations card"). */
export const paystackPayments = z.object({
  lastReceiptAt: z.iso.datetime().nullable(),
  /** Payments Paystack couldn't confirm after every try: **Try again**. */
  stuck: z.number().int().min(0),
  /** Finance slice 13: the last settlement, its check and the read's health. */
  settlements: paystackSettlementsLine,
})
export type PaystackPayments = z.infer<typeof paystackPayments>

/** A receipt's Paystack facts (Receipts list and page). */
export const receiptPaystack = z.object({
  reference: z.string(),
  channel: z.string(),
  /**
   * Finance slice 13 (plan §2 rule 6): the Lagos day Paystack was paid ("Paid 28 Oct 2026
   * through Paystack"), which a receipt matched later is not dated.
   */
  paidOn: isoDate,
  /** Matched from Unmatched money in: by whom ("Matched from Unmatched money in by …"). */
  matchedBy: z.string().nullable(),
})

/**
 * The smallest card payment a link takes (plan §2 rule 13, owner Q4): a product rule, not
 * Paystack's.
 */
export const PAY_LINK_MINIMUM = '100.00'
