import { z } from 'zod'
import { Decimal } from '../common/decimal'
import { badRequestReason, conflictReason } from '../common/errors'
import { money } from '../common/money'
import { nigerianState } from '../common/nigeria'
import { id, isoDate } from '../common/schemas'
import { SETTLE_ZERO_MESSAGE } from './bill-payment-words'
import {
  BILL_VOID_REASON_MAX,
  BILL_VOID_REASON_MIN,
  MAX_BILL_LINES,
  WHT_CATEGORIES,
} from './catalog'

// Bill payments' schemas (Finance slice 9 plan §4). Inputs are strict; money in outputs is 2-dp
// text. The sheet never works WHT out itself: `payPreview` does, with the same engine as `pay`.

export const WHT_AUTHORITIES = ['nrs', 'state'] as const
export const WHT_EXEMPTIONS = ['none_category', 'small_supplier', 'small_payer'] as const
export const whtAuthority = z.enum(WHT_AUTHORITIES)
export const whtExemption = z.enum(WHT_EXEMPTIONS)
export type WhtExemption = z.infer<typeof whtExemption>

const moneyText = z.string().regex(/^-?\d{1,18}\.\d{2}$/)
const version = z.number().int().min(1)
const settle = money.refine((v) => new Decimal(v).gt(0), { message: SETTLE_ZERO_MESSAGE })

/** Words the sheet shows instead of the form, or under it (a refusal as data). */
export const payRefusal = z.object({
  reason: z.union([conflictReason, badRequestReason]),
  message: z.string(),
})
export type PayRefusal = z.infer<typeof payRefusal>

export const billPayStartInput = z.strictObject({ billId: id })

export const billPayStart = z.object({
  billId: id,
  number: z.string(),
  version: z.number().int(),
  vendor: z.object({ id, name: z.string() }),
  companyName: z.string(),
  total: moneyText,
  paid: moneyText,
  outstanding: moneyText,
  billDate: isoDate,
  today: isoDate,
  /** The earliest open day on or after the bill date. */
  firstOpenDay: isoDate,
  /** The company's NGN bank accounts: "Wema ··6789", its ledger balance (null before the books). */
  accounts: z.array(z.object({ id, label: z.string(), balance: moneyText.nullable() })).max(50),
  /** A void waiting, a bill not payable, or books locked through today. */
  blocked: payRefusal.extend({ requestId: id.nullable() }).nullable(),
})
export type BillPayStart = z.infer<typeof billPayStart>

export const billPayPreviewInput = z.strictObject({
  billId: id,
  version,
  settle,
  paidOn: isoDate,
})
export type BillPayPreviewInput = z.input<typeof billPayPreviewInput>

/** One bill line's WHT on a payment, worked out or as stored. */
export const billPaymentWhtLine = z.object({
  position: z.number().int().min(1),
  description: z.string(),
  category: z.enum(WHT_CATEGORIES),
  base: moneyText,
  /** The rate applied (the rule's × the no-TIN multiplier), or null when exempt. */
  rate: z.string().nullable(),
  doubled: z.boolean(),
  amount: moneyText,
  authority: z
    .object({ kind: whtAuthority, state: nigerianState.nullable(), label: z.string() })
    .nullable(),
  exemption: whtExemption.nullable(),
})
export type BillPaymentWhtLine = z.infer<typeof billPaymentWhtLine>

export const billPayPreview = z.object({
  settle: moneyText,
  settlesRest: z.boolean(),
  wht: moneyText,
  bank: moneyText,
  lines: z.array(billPaymentWhtLine).max(MAX_BILL_LINES),
  /** The no-TIN, small-supplier, small-payer and crossing words. */
  notes: z.array(z.string()).max(5),
  /** False while any rule read is unverified. */
  verified: z.boolean(),
  /** e.g. `wht_rule_missing` with its words: Pay stays off. */
  refusal: payRefusal.nullable(),
})
export type BillPayPreview = z.infer<typeof billPayPreview>

export const payBillInput = z.strictObject({
  billId: id,
  version,
  // Any UUID: the browser makes it with crypto.randomUUID() (v4), as refunds and receipts do.
  requestKey: z.uuid(),
  settle,
  paidOn: isoDate,
  collectionAccountId: id,
  bankReference: z.string().trim().min(1).max(60).optional(),
  note: z.string().trim().max(300).optional(),
})
export type PayBillInput = z.input<typeof payBillInput>

const entryRef = z.object({ id, number: z.string() })

/** A payment as the bill page shows it. */
export const billPayment = z.object({
  id,
  paidOn: isoDate,
  /** "Wema ··6789". */
  account: z.string(),
  reference: z.string().nullable(),
  settled: moneyText,
  wht: moneyText,
  bank: moneyText,
  recordedBy: z.string(),
  entry: entryRef.nullable(),
  whtLines: z.array(billPaymentWhtLine).max(MAX_BILL_LINES),
  /** PR 3 (decision 0084). */
  reversal: z
    .object({
      state: z.enum(['waiting', 'reversed']),
      reason: z.string(),
      by: z.string(),
      on: isoDate.nullable(),
      entry: entryRef.nullable(),
      requestId: id.nullable(),
    })
    .nullable(),
  /**
   * The payment's last reversal request that ended unapproved, while none waits or posted: rejected
   * (by whom, their comment), expired, or out of date (the bill changed). A cancelled one is silent.
   */
  reversalEnded: z
    .object({
      how: z.enum(['rejected', 'expired', 'out_of_date']),
      by: z.string(),
      comment: z.string().nullable(),
    })
    .nullish(),
  /**
   * Finance slice 10 (decision 0085): the live remittance that covers this payment's WHT, with its
   * credit note. Shown whatever `finance.tax` says: it is why the payment can't be reversed
   * (0085, `whtRemittedMessage`). `dueOn` needs Taxes.
   */
  remittance: z
    .object({
      id,
      paidOn: isoDate,
      reference: z.string(),
      authorityLabel: z.string(),
      creditNote: z.object({ id, number: z.string() }).nullable(),
    })
    .nullish(),
  /** When WHT on it is still to be remitted: the period's due date (from the rule). */
  dueOn: isoDate.nullish(),
})
export type BillPayment = z.infer<typeof billPayment>

/**
 * Reverse a payment (Finance slice 9 PR 3, decision 0084): the payment, the bill's version the
 * page read, and why. Goes for approval (`finance.bill_payment.reverse`); nothing changes while
 * it waits.
 */
export const reverseBillPaymentInput = z.strictObject({
  paymentId: id,
  billVersion: version,
  reason: z
    .string()
    .trim()
    .min(BILL_VOID_REASON_MIN, {
      message: `Say why in at least ${BILL_VOID_REASON_MIN} characters`,
    })
    .max(BILL_VOID_REASON_MAX, { message: `Use ${BILL_VOID_REASON_MAX} characters or fewer` }),
})
export type ReverseBillPaymentInput = z.input<typeof reverseBillPaymentInput>
