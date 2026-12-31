import { z } from 'zod'
import { id, isoDate, paginated, paginationInput } from '../common/schemas'

/** Paystack's own currency code (any ISO 4217 code, not only the ones Vento Real Estate sells in). */
const paystackCurrency = z.string().regex(/^[A-Z]{3}$/)

// Finance slice 13 (plan §4; decisions 0092, 0093): Paystack's fees and settlements, and resolving
// Unmatched money in. The whole slice's contract is here from PR 1, so the screens build against
// it while the API lands: PR 1 serves the settlements, Mark explained and Read settlements now;
// PR 2 the match preview, Match and issue receipt, Leave for later and Close.

/** How a stored settlement compares with its own transactions (plan §2 rule 4), first that applies. */
export const SETTLEMENT_CHECKS = ['agrees', 'differs', 'deducted', 'unknown', 'not_naira'] as const
export const settlementCheck = z.enum(SETTLEMENT_CHECKS)
export type SettlementCheck = z.infer<typeof settlementCheck>

// Product rules, not Paystack's or the law's (plan "Sources"): each named once.
/** A settlement pull re-reads this many days before the last stored settlement date. */
export const SETTLEMENT_REREAD_DAYS = 7
/** A settlement with a reference Vento can't place is stored as `unknown` this long after its date. */
export const SETTLEMENT_UNPLACED_DAYS = 3
/** At most this many unknown references are kept on a settlement. */
export const SETTLEMENT_UNKNOWN_KEPT = 20
/** **Read settlements now** once every this many minutes per company. */
export const SETTLEMENT_READ_EVERY_MINUTES = 10
/** A connection that ended this many days ago is still read (its last payouts). */
export const SETTLEMENT_ENDED_DAYS = 60
/** Notes on a settlement or a queue row. */
export const NOTE_MIN = 5
export const NOTE_MAX = 500

const amount = z.string().regex(/^\d{1,14}\.\d{2}$/)
/**
 * A difference can lean either way: what Paystack paid (`effective_amount`) less what Vento
 * Real Estate expected, so a deduction shows as a negative difference too.
 */
const signedAmount = z.string().regex(/^-?\d{1,14}\.\d{2}$/)

export const settlementNote = z
  .string()
  .trim()
  .min(NOTE_MIN, { message: `Write at least ${NOTE_MIN} characters` })
  .max(NOTE_MAX, { message: `Keep the note under ${NOTE_MAX} characters` })

export const settlementsInput = paginationInput.extend({
  entityId: id,
  /** *Flagged* (every check but `agrees`, not yet explained, as the card counts) or *All*. */
  flagged: z.boolean().default(true),
})
export type SettlementsInput = z.input<typeof settlementsInput>

export const settlementRow = z.object({
  id,
  /** The Lagos day Paystack settled on. */
  settledOn: isoDate,
  /** What Paystack paid (its `effective_amount`). */
  paid: amount,
  /** Paystack's own currency for it (any ISO 4217 code). */
  currency: paystackCurrency,
  payments: z.number().int().min(0),
  /** Σ (charged − fees) of its transactions, from Vento's own records. */
  expected: amount,
  /**
   * What Paystack paid (`paid`) less expected: 0.00 when it agrees; on `deducted`, minus the
   * deduction; on `differs`, the money that went missing (or came extra).
   */
  difference: signedAmount,
  /** Paystack's deductions, when it took any (a refund or chargeback: *unverified* meaning). */
  deductions: amount.nullable(),
  check: settlementCheck,
  /** "adds up", "₦2,000.00 short of its payments" … */
  checkWords: z.string(),
  /** References Paystack listed that Vento couldn't place (up to 20). */
  unknownReferences: z.array(z.string()),
  /** The bank account it reached: the connection's *Settles to* when read. */
  bankAccount: z.object({ id, label: z.string() }),
  /** Its `settled` journal entry; null when not posted (not naira, or books not started). */
  entry: z.object({ id, number: z.string() }).nullable(),
  explained: z.object({ note: z.string(), by: z.string(), at: z.iso.datetime() }).nullable(),
})
export type SettlementRow = z.infer<typeof settlementRow>
/** Newest first. */
export const settlementList = paginated(settlementRow)
export type SettlementList = z.infer<typeof settlementList>

/** **Mark explained** on a flagged settlement: once, with a note. */
export const explainSettlementInput = z.strictObject({ id, note: settlementNote })

/** **Read settlements now**: Paystack is asked after the response. */
export const readSettlementsInput = z.strictObject({ entityId: id })
export const readSettlementsOutput = z.object({ status: z.literal('asked') })

/** The Paystack card's *Settlements* line (plan §7 "Card and Settlements panel"). */
export const paystackSettlementsLine = z.object({
  lastSettledOn: isoDate.nullable(),
  lastPaid: amount.nullable(),
  /** The newest settlement's currency: a payout not in naira is never shown in naira. */
  currency: paystackCurrency.nullable(),
  lastCheck: settlementCheck.nullable(),
  /** When Paystack's settlements were last read without an error. */
  readAt: z.iso.datetime().nullable(),
  /** The last read failed (Paystack down, the key refused). */
  failing: z.boolean(),
  /** Settlements flagged and not yet marked explained. */
  flagged: z.number().int().min(0),
  /** The newest of those, for the rose line ("Settlement on 14 Jan 2027 is ₦2,000.00 short…"). */
  flag: z
    .object({
      id,
      settledOn: isoDate,
      check: settlementCheck,
      difference: signedAmount,
      currency: paystackCurrency,
    })
    .nullable(),
})
export type PaystackSettlementsLine = z.infer<typeof paystackSettlementsLine>

// --- Resolving Unmatched money in (PR 2; decision 0093) ------------------------------------------

export const matchPreviewInput = z.strictObject({ id, subscriptionId: id })

const previewLine = z.object({
  scheduleRowId: id,
  label: z.string(),
  dueOn: isoDate,
  amount,
  /** What the row still needs after this receipt; "0.00" when it's now paid. */
  leftAfter: amount,
})

/** Where the receipt's debit comes from (plan §2 rule 9). `later`: the books haven't started. */
export const MATCH_POSTS_FROM = ['suspense', 'opening_equity', 'later'] as const

export const matchPreview = z.object({
  /** The receipt's date: the first day the books take on or after the paid day. */
  receivedOn: isoDate,
  /** The Lagos day Paystack was paid. */
  paidOn: isoDate,
  lines: z.array(previewLine),
  /** Beyond the sale's balance: credit on the sale. */
  credit: amount,
  postsFrom: z.enum(MATCH_POSTS_FROM),
  /** Sent back on **Match and issue receipt**; a different one is CONFLICT `allocation_changed`. */
  digest: z.string().min(1).max(20_000),
})
export type MatchPreview = z.infer<typeof matchPreview>

export const resolveUnmatchedInput = z.strictObject({
  id,
  subscriptionId: id,
  expectedAllocation: z.string().min(1).max(20_000),
})
export const resolveUnmatchedOutput = z.object({
  receipt: z.object({ id, number: z.string() }),
  /** "a•••@gmail.com", or null when the buyer has no email. */
  emailTo: z.string().nullable(),
})
export type ResolveUnmatchedOutput = z.infer<typeof resolveUnmatchedOutput>

/** **Leave for later** and **Close · refunded in Paystack**: a note on the row. */
export const unmatchedNoteInput = z.strictObject({ id, note: settlementNote })
