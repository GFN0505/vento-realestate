import { z } from 'zod'
import { Decimal } from '../common/decimal'
import { money } from '../common/money'
import { currency, id, isoDate, paginated, paginationInput } from '../common/schemas'
import { HIDDEN_CHARACTERS_IN_TEXT_MESSAGE, hasHiddenCharactersInText } from '../common/text'
import { rateRef } from '../ledger/fx-ref'
import { receiptPaystack } from '../paystack/money-schema'
import { FX_RATE_SOURCES } from '../sales/catalog'
import { scheduleLine, subscriptionMoney } from './money-schema'
import {
  BANK_REFERENCE_MAX,
  CLEAR_NOTE_MAX,
  CLEAR_NOTE_MIN,
  HOLD_REASONS,
  RECEIPT_METHODS,
  RECEIPT_NOTE_MAX,
  RECEIPT_STATUSES,
  REVERSAL_NOTE_MAX,
  REVERSAL_NOTE_MIN,
  REVERSAL_REASONS,
} from './receipts-catalog'
import { fxRate } from './schedule-schema'

// Receipts (payments plan §5, spec *Receipt*, *Reversal*). Money is a decimal string in the
// plan's currency; a foreign receipt carries its rate, source and date, and its NGN equivalent is
// worked out on the server (round half up to the kobo), never sent by the browser.

const amount = z.string().regex(/^-?\d{1,14}\.\d{2}$/)

const text = (max: number, words: string) =>
  z
    .string()
    .trim()
    .max(max, { message: `Keep the ${words} under ${max} characters` })
    .refine((v) => !hasHiddenCharactersInText(v), { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE })
    .transform((v) => (v === '' ? null : v))

const why = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min, { message: 'Say why, in a few words' })
    .max(max, { message: `Keep it under ${max} characters` })

export const receiptFx = z.strictObject({
  rate: fxRate,
  source: z.enum(FX_RATE_SOURCES),
  date: isoDate,
})
export type ReceiptFx = z.infer<typeof receiptFx>

/** A receipt's rate can't be from a day after the money came in (Finance slice 7 PR 3). */
export const FX_DATE_AFTER_RECEIVED_MESSAGE =
  "The rate's date can't be after the day the money came in. Pick that day or an earlier one."

export const recordReceiptInput = z
  .strictObject({
    subscriptionId: id,
    amount: money.refine((v) => new Decimal(v).gt(0), { message: 'Enter an amount above zero' }),
    /** The currency the person typed in: the plan's (Release 1), refused otherwise. */
    currency,
    receivedOn: isoDate,
    method: z.enum(RECEIPT_METHODS),
    collectionAccountId: id,
    bankReference: text(BANK_REFERENCE_MAX, 'reference').nullish(),
    note: text(RECEIPT_NOTE_MAX, 'note').nullish(),
    fx: receiptFx.nullish(),
    /** `allocationDigest` of the preview the person confirmed. */
    expectedAllocation: z.string().min(1).max(20_000),
    /** **Record anyway** on a possible duplicate: the receipt it matched. */
    duplicateOf: id.nullish(),
    emailReceipt: z.boolean(),
    /** The sheet's own key: sending the same one again returns the first receipt. */
    requestKey: z.uuid().nullish(),
    /**
     * Three ways to get paid B3: Record receipt opened from a buyer's "I've sent it". The receipt
     * and the notice change in one transaction; `seenInBank` is the sheet's tick ("I've seen
     * ₦2,479,167.00 in Wema ··6789") and comes only with the notice.
     */
    transferNoticeId: id.nullish(),
    seenInBank: z.literal(true).nullish(),
  })
  .refine((v) => !v.fx || v.fx.date <= v.receivedOn, {
    path: ['fx', 'date'],
    message: FX_DATE_AFTER_RECEIVED_MESSAGE,
  })
  .refine((v) => Boolean(v.transferNoticeId) === (v.seenInBank === true), {
    path: ['seenInBank'],
    message: "Tick that you've seen the money in the bank",
  })
export type RecordReceiptInput = z.input<typeof recordReceiptInput>
export type RecordReceiptParsed = z.output<typeof recordReceiptInput>

export const receiptById = z.strictObject({ id })

export const receiptAccount = z.object({
  id,
  bankName: z.string(),
  accountName: z.string(),
  accountNumber: z.string(),
  currency,
})

/** One read for the Record receipt sheet. */
export const receiptDraft = z.object({
  subscription: z.object({
    id,
    number: z.string(),
    status: z.string(),
    buyerName: z.string(),
    unitNumber: z.string(),
    projectName: z.string(),
    entityId: id,
    entityName: z.string(),
    createdOn: isoDate,
  }),
  currency,
  money: subscriptionMoney,
  rows: z.array(scheduleLine),
  accounts: z.array(receiptAccount),
  defaultMethod: z.enum(RECEIPT_METHODS),
  /** "a••••@gmail.com", or null when the buyer has none (the switch is off). */
  buyerEmail: z.string().nullable(),
  /** The last rate the organization used for this currency, to pre-fill. */
  lastRate: receiptFx.nullable(),
  /**
   * Finance slice 7 (decision 0077): the CBN rate offered for today in the sale's currency (the
   * latest within 7 days), pre-filled before `lastRate`. Null for a naira sale, with no CBN rate in
   * the window, or with Accounting (`finance.ledger`) not available.
   */
  cbnRate: rateRef.nullable(),
  /** The cash limit for this buyer's kind on today; null when no rule (every cash receipt is held). */
  cashRule: z.object({ limitNgn: amount, verified: z.boolean() }).nullable(),
  /**
   * What the sheet needs to warn exactly as the server will hold (aml-cash.ts): the cash limit's
   * versions for the buyer's kind from the sale's date (`to` exclusive; a day none covers holds
   * every cash receipt), the buyer's counted cash in naira per day since then, and for a foreign
   * sale its rate and the organization's FX tolerance.
   */
  aml: z.object({
    cashLimits: z.array(z.object({ from: isoDate, to: isoDate.nullable(), limitNgn: amount })),
    cashByDay: z.array(z.object({ day: isoDate, ngn: amount })),
    saleRate: z.string().nullable(),
    fxTolerancePercent: z.string().nullable(),
  }),
})
export type ReceiptDraft = z.infer<typeof receiptDraft>

/** The CBN rate offered for a received-on day (Record receipt asks again when the date changes). */
export const receiptRateInput = z.strictObject({ subscriptionId: id, on: isoDate })
export type ReceiptRateInput = z.input<typeof receiptRateInput>

export const receiptRate = z.object({ cbn: rateRef.nullable() })
export type ReceiptRate = z.infer<typeof receiptRate>

export const allocationLineView = z.object({
  scheduleRowId: id,
  label: z.string(),
  amount,
  /** The row's status now (after this receipt). */
  status: scheduleLine.shape.status,
})

export const receiptRow = z.object({
  id,
  number: z.string(),
  receivedOn: isoDate,
  subscriptionId: id,
  subscriptionNumber: z.string(),
  buyerName: z.string(),
  unitNumber: z.string(),
  projectName: z.string(),
  entityId: id,
  amount,
  currency,
  amountNgn: amount,
  method: z.enum(RECEIPT_METHODS),
  status: z.enum(RECEIPT_STATUSES),
  /** Finance slice 12: recorded by Paystack, with its reference and channel; null otherwise. */
  paystack: receiptPaystack.nullable(),
})
export type ReceiptRow = z.infer<typeof receiptRow>

/**
 * Finance slice 14 (decision 0094): a receipt issued from a bank statement line ("From Wema Bank
 * ··6789 statement · 28 Dec 2026"), with the statement it's on.
 */
export const receiptStatementLine = z.object({
  statementId: id,
  lineOn: isoDate,
  /** "Wema Bank ··6789". */
  account: z.string(),
})
export type ReceiptStatementLine = z.infer<typeof receiptStatementLine>

export const receiptDetail = receiptRow.extend({
  entityName: z.string(),
  /** Finance slice 14: issued from (or linked to) a bank statement line; null otherwise. */
  statementLine: receiptStatementLine.nullable(),
  fx: receiptFx.nullable(),
  account: z.object({ bankName: z.string(), accountTail: z.string() }),
  bankReference: z.string().nullable(),
  note: z.string().nullable(),
  /** "Paystack" for Paystack's receipts (no person recorded them). */
  recordedByName: z.string(),
  /** Finance slice 12 (decision 0089): a person, or Paystack. */
  recordedBy: z.union([z.object({ name: z.string() }), z.literal('paystack')]),
  recordedAt: z.iso.datetime({ offset: true }),
  appliedTo: z.array(allocationLineView),
  /** The part of this receipt no row took. */
  credit: amount,
  held: z
    .object({
      reason: z.enum(HOLD_REASONS),
      clearedAt: z.iso.datetime({ offset: true }).nullable(),
      clearedByName: z.string().nullable(),
      clearNote: z.string().nullable(),
      noOtherClearer: z.boolean(),
    })
    .nullable(),
  reversal: z
    .object({
      reason: z.enum(REVERSAL_REASONS),
      note: z.string(),
      requestedByName: z.string(),
      reversedAt: z.iso.datetime({ offset: true }),
      approvedBy: z.array(z.string()),
    })
    .nullable(),
  /** A reversal waiting for approval: Cancel request opens it. */
  waiting: z.object({ requestId: id }).nullable(),
  duplicateOf: z.object({ id, number: z.string() }).nullable(),
  /** "a••••@gmail.com": where **Email receipt** sends it, or null when the buyer has none. */
  emailTo: z.string().nullable(),
  can: z.object({ reverse: z.boolean(), clear: z.boolean(), email: z.boolean() }),
  /** Why an action is refused, in the person's words (shown in place of the button). */
  refusals: z.object({ reverse: z.string().nullable(), clear: z.string().nullable() }),
})
export type ReceiptDetail = z.infer<typeof receiptDetail>

export const recordReceiptOutput = z.object({
  receipt: receiptDetail,
  credit: amount,
  held: z.boolean(),
  subscriptionStatus: z.string(),
  /** After commit: the PDF was emailed, the email failed (the receipt stands), or no email. */
  emailed: z.enum(['sent', 'failed', 'skipped']),
})
export type RecordReceiptOutput = z.infer<typeof recordReceiptOutput>

export const RECEIPT_SORTS = ['newest', 'oldest'] as const

export const listReceiptsInput = paginationInput.extend({
  q: z.string().trim().max(80).optional(),
  status: z.enum(['held', 'reversed']).optional(),
  entityId: id.optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  sort: z.enum(RECEIPT_SORTS).default('newest'),
})

export const receiptList = paginated(receiptRow).extend({
  /** "₦184,000,000 received this month · 23 receipts": counted receipts, Lagos month. */
  monthTotalNgn: amount,
  /** Of the month's total, cash held for AML review. */
  monthHeldNgn: amount,
  monthCount: z.number().int().min(0),
})

export const receiptSubscriptionsInput = z.strictObject({
  q: z.string().trim().min(2).max(80),
  pageSize: z.number().int().min(1).max(8).default(8),
  /** Only this company's sales (Unmatched money in matches within the payment's company). */
  entityId: id.optional(),
  /** Only sales in this currency (Unmatched money in matches naira only). */
  currency: currency.optional(),
})

export const receiptSubscriptionPick = z.object({
  id,
  number: z.string(),
  buyerName: z.string(),
  unitNumber: z.string(),
  projectName: z.string(),
  entityName: z.string(),
  currency,
  balance: amount,
})

export const receiptSubscriptions = z.object({ items: z.array(receiptSubscriptionPick) })

export const reverseReceiptInput = z.strictObject({
  id,
  reason: z.enum(REVERSAL_REASONS),
  note: why(REVERSAL_NOTE_MIN, REVERSAL_NOTE_MAX),
})

export const reverseReceiptOutput = z.discriminatedUnion('status', [
  z.object({ status: z.literal('pending'), requestId: id, waitingOn: z.string() }),
  z.object({ status: z.literal('done'), receipt: receiptDetail }),
])

export const receiptLinkInput = z.strictObject({
  id,
  disposition: z.enum(['inline', 'attachment']).default('attachment'),
})

export const receiptLinkOutput = z.object({
  url: z.string(),
  expiresAt: z.iso.datetime({ offset: true }),
  fileName: z.string(),
})

export const emailReceiptOutput = z.object({ emailed: z.boolean() })

/** Held cash for Compliance (who may have no Finance access). */
export const heldCashRow = z.object({
  id,
  number: z.string(),
  receivedOn: isoDate,
  subscriptionNumber: z.string(),
  buyerName: z.string(),
  unitNumber: z.string(),
  projectName: z.string(),
  entityName: z.string(),
  amount,
  currency,
  amountNgn: amount,
  recordedByName: z.string(),
  reason: z.enum(HOLD_REASONS),
  /** Why this person can't clear it, or null when they can. */
  refusal: z.string().nullable(),
})

export type HeldCashRow = z.infer<typeof heldCashRow>

export const heldCashList = z.object({ items: z.array(heldCashRow) })

export const clearHeldCashInput = z.strictObject({
  id,
  note: why(CLEAR_NOTE_MIN, CLEAR_NOTE_MAX),
})

export const clearHeldCashOutput = z.object({
  receipt: heldCashRow,
  noOtherClearer: z.boolean(),
  emailed: z.enum(['sent', 'failed', 'skipped']),
})

/** The subscription's receipts (Sales view): what a sales person may see and share. */
export const subscriptionReceiptsInput = z.strictObject({ subscriptionId: id })

export const subscriptionReceipt = z.object({
  id,
  number: z.string(),
  receivedOn: isoDate,
  amount,
  currency,
  method: z.enum(RECEIPT_METHODS),
  status: z.enum(RECEIPT_STATUSES),
})
export type SubscriptionReceipt = z.infer<typeof subscriptionReceipt>

export const subscriptionReceipts = z.object({
  items: z.array(subscriptionReceipt),
  /**
   * Paid before Vento Real Estate (payments slice 3): an imported sale's opening position, shown
   * first on the Payments card; null for every other sale. Never a numbered receipt.
   */
  opening: z.object({ amount, currency, asAt: isoDate }).nullable(),
})

export const subscriptionReceiptLinkInput = z.strictObject({
  subscriptionId: id,
  receiptId: id,
  disposition: z.enum(['inline', 'attachment']).default('attachment'),
})
