import { BILL_VOID_REASON_MAX, BILL_VOID_REASON_MIN, VAT_ON_COSTS } from '@vento/shared'
import { z } from 'zod'

// The bill approval's keys and stored payload, apart from the plug-in so the bill's reads and its
// approve can name them without importing the plug-in (which imports them).

export const BILL_ACTION = 'finance.bill.approve' as const
export const BILL_TARGET = 'vendor_bill'

/**
 * What the request stores: the bill, the version it was sent at, and the company's VAT on costs
 * then (the treatment the approver read). Never amounts or names.
 */
export const billPayload = z.strictObject({
  billId: z.uuid(),
  version: z.number().int().min(1),
  vatOnCosts: z.enum(VAT_ON_COSTS),
})
export type BillPayload = z.infer<typeof billPayload>

/** Voiding an approved bill (decision 0082): its own action, rules and request per bill. */
export const BILL_VOID_ACTION = 'finance.bill.void' as const

/**
 * What a void request stores: the bill, the version it was asked at (an approved bill moves only
 * by being voided or, slice 9, paid), and the reason, which becomes the bill's void reason.
 */
export const billVoidPayload = z.strictObject({
  billId: z.uuid(),
  version: z.number().int().min(1),
  reason: z.string().min(BILL_VOID_REASON_MIN).max(BILL_VOID_REASON_MAX),
})
export type BillVoidPayload = z.infer<typeof billVoidPayload>

/** Reversing a bill payment (decision 0084): its own action, rules and request per payment. */
export const PAYMENT_REVERSE_ACTION = 'finance.bill_payment.reverse' as const
export const PAYMENT_TARGET = 'bill_payment'

/**
 * What a reversal request stores: the payment, the bill's version it was asked at (any payment
 * or reversal since moves it), and the reason, which becomes the reversal's. Never amounts.
 */
export const paymentReversePayload = z.strictObject({
  paymentId: z.uuid(),
  billVersion: z.number().int().min(1),
  reason: z.string().min(BILL_VOID_REASON_MIN).max(BILL_VOID_REASON_MAX),
})
export type PaymentReversePayload = z.infer<typeof paymentReversePayload>
