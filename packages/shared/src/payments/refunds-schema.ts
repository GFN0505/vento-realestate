import { z } from 'zod'
import { Decimal } from '../common/decimal'
import { money } from '../common/money'
import { currency, id, isoDate } from '../common/schemas'
import { HIDDEN_CHARACTERS_IN_TEXT_MESSAGE, hasHiddenCharactersInText } from '../common/text'
import { receiptFx } from './receipts-schema'
import {
  CHANGE_REASON_MAX,
  CHANGE_REASON_MIN,
  REFUND_CLAUSE_MAX,
  REFUND_NOTE_MAX,
  REFUND_REFERENCE_MAX,
  REFUND_STATUSES,
} from './refunds'

// Refunds (Sales slice 7 plan §4): refund terms per project, the quote, the refund due and the
// payments Finance records after the bank has paid. Money is a decimal string in the plan's
// currency; a foreign payment carries its own rate, source and date, and its naira figure is
// worked out on the server (half up to the kobo), never sent by the browser.

const amount = z.string().regex(/^-?\d{1,14}\.\d{2}$/)

const plain = (v: string) => !hasHiddenCharactersInText(v)

const optionalText = (max: number, words: string) =>
  z
    .string()
    .trim()
    .max(max, { message: `Keep the ${words} under ${max} characters` })
    .refine(plain, { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE })
    .transform((v) => (v === '' ? null : v))

/** 0–100 with up to two decimals: "15", "12.5", "9.75". */
const KEEP_PERCENT = /^\d{1,3}(\.\d{1,2})?$/

// zod runs a refine even after the regex fails, so the refine checks the shape itself: a blank or
// malformed share is the regex's message, never a DecimalError (a 500 on the server).
export const keepPercent = z
  .string()
  .trim()
  .regex(KEEP_PERCENT, { message: 'Enter a percent like 10 or 12.5' })
  .refine((v) => !KEEP_PERCENT.test(v) || new Decimal(v).lte(100), {
    message: 'Enter a percent from 0 to 100',
  })
  .transform((v) => new Decimal(v).toFixed(2))

/** "9.1": up to 20 characters; empty means no clause. */
export const refundClause = optionalText(REFUND_CLAUSE_MAX, 'clause')

/** One kind's terms: what the contract lets the developer keep, and from which clause. */
export const keepTerms = z.strictObject({ percent: keepPercent, clause: refundClause.nullish() })

/** Refund terms per project (Documents edit keeps them with the letter terms). */
export const refundTerms = z.strictObject({ onCancel: keepTerms, onDefault: keepTerms })
export type RefundTermsInput = z.input<typeof refundTerms>

export const refundTermsView = z.object({
  onCancel: z.object({ percent: z.string(), clause: z.string().nullable() }),
  onDefault: z.object({ percent: z.string(), clause: z.string().nullable() }),
})
export type RefundTermsView = z.infer<typeof refundTermsView>

/** **Change deduction**: what is kept instead of the terms' share, and why. */
export const keptOverride = z.strictObject({
  amount: money,
  reason: z
    .string()
    .trim()
    .min(CHANGE_REASON_MIN, { message: 'Say why, in a few words' })
    .max(CHANGE_REASON_MAX, { message: `Keep it under ${CHANGE_REASON_MAX} characters` })
    .refine(plain, { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE }),
})

export const refundQuoteView = z.object({
  received: amount,
  currency,
  /** Counted receipts in naira, each at its own rate (the approval amount). */
  receivedNgn: amount,
  termsPercent: z.string(),
  clause: z.string().nullable(),
  kept: amount,
  due: amount,
  termsKept: amount,
  changeReason: z.string().nullable(),
})
export type RefundQuoteView = z.infer<typeof refundQuoteView>

export const refundPayment = z.object({
  id,
  paidOn: isoDate,
  amount,
  currency,
  /** Naira at this payment's own rate (the amount for NGN). */
  amountNgn: amount,
  fx: receiptFx.nullable(),
  /** The rate is further from the sale's than the organization's tolerance (as receipts). */
  fxRateOff: z.boolean(),
  account: z.object({ id, bankName: z.string(), accountTail: z.string() }),
  bankReference: z.string().nullable(),
  note: z.string().nullable(),
  recordedByName: z.string(),
  recordedAt: z.iso.datetime(),
})
export type RefundPayment = z.infer<typeof refundPayment>

/** A sale's refund: the frozen quote, what has been paid back and what is left. */
export const refundSummary = z.object({
  id,
  subscriptionId: id,
  currency,
  received: amount,
  termsPercent: z.string(),
  clause: z.string().nullable(),
  kept: amount,
  due: amount,
  changeReason: z.string().nullable(),
  refunded: amount,
  outstanding: amount,
  status: z.enum(REFUND_STATUSES),
  recordedOn: isoDate,
  /** Oldest first. */
  payments: z.array(refundPayment),
  can: z.object({ recordPayment: z.boolean() }),
})
export type RefundSummary = z.infer<typeof refundSummary>

export const refundBySubscription = z.strictObject({ subscriptionId: id })

export const recordRefundPaymentInput = z.strictObject({
  refundId: id,
  amount: money.refine((v) => new Decimal(v).gt(0), { message: 'Enter an amount above zero' }),
  paidOn: isoDate,
  collectionAccountId: id,
  bankReference: optionalText(REFUND_REFERENCE_MAX, 'reference').nullish(),
  note: optionalText(REFUND_NOTE_MAX, 'note').nullish(),
  /** Required for a foreign plan, refused for a naira one. */
  fx: receiptFx.nullish(),
  /** The sheet's own key: sending the same one again returns the first payment. */
  requestKey: z.uuid(),
})
export type RecordRefundPaymentInput = z.input<typeof recordRefundPaymentInput>
export type RecordRefundPaymentParsed = z.output<typeof recordRefundPaymentInput>

export const recordRefundPaymentOutput = z.object({
  payment: refundPayment,
  refund: refundSummary,
})
