import { currency, FX_RATE_SOURCES, isoDate, RECEIPT_METHODS } from '@vento/shared'
import { z } from 'zod'

// What a receipt's PDF and email print (decision 0037): taken in the record transaction and
// frozen on the row, so later branding, schedule or name changes never change an issued receipt.
// The developer's brand only (decision 0045). The buyer appears by name; never their email,
// phone or ID.

export const RECEIPT_SNAPSHOT_VERSION = 1

const amount = z.string().regex(/^\d{1,14}\.\d{2}$/)

export const receiptSnapshot = z.object({
  version: z.literal(RECEIPT_SNAPSHOT_VERSION),
  number: z.string(),
  subscriptionNumber: z.string(),
  receivedOn: isoDate,
  recordedOn: isoDate,
  recordedByName: z.string(),
  amount,
  currency,
  amountNgn: amount,
  fx: z.object({ rate: z.string(), source: z.enum(FX_RATE_SOURCES), date: isoDate }).nullable(),
  method: z.enum(RECEIPT_METHODS),
  account: z.object({ bankName: z.string(), accountTail: z.string() }),
  bankReference: z.string().nullable(),
  /**
   * Finance slice 13 (plan §2 rule 6): a receipt that came through Paystack, the Lagos day it was
   * paid ("Paid 28 Oct 2026 through Paystack"). Absent on earlier snapshots and other receipts.
   */
  paidThroughPaystackOn: isoDate.optional(),
  /**
   * Finance slice 14 (decision 0094): a receipt issued from a bank statement line, the account and
   * the bank's day ("From Wema Bank ··6789 statement · 28 Dec 2026"). Absent otherwise.
   */
  fromStatement: z.object({ account: z.string(), lineOn: isoDate }).optional(),
  brand: z.object({
    primary: z.string(),
    onPrimary: z.string(),
    accent: z.string(),
    logoFileId: z.string().nullable(),
    tagline: z.string().nullable(),
    contact: z
      .object({
        phone: z.string().nullable(),
        email: z.string().nullable(),
        address: z.string().nullable(),
        website: z.string().nullable(),
      })
      .nullable(),
  }),
  company: z.object({
    name: z.string(),
    rcNumber: z.string().nullable(),
    tin: z.string().nullable(),
    organizationName: z.string(),
  }),
  buyer: z.object({ name: z.string() }),
  unit: z.object({ number: z.string() }),
  project: z.object({ name: z.string() }),
  lines: z.array(z.object({ label: z.string(), amount, leftAfter: amount })),
  /** The part of this receipt no row took. */
  credit: amount,
  after: z.object({
    contractTotal: amount,
    received: amount,
    balance: amount,
    nextDue: z.object({ dueOn: isoDate, amount }).nullable(),
  }),
})
export type ReceiptSnapshot = z.infer<typeof receiptSnapshot>

/**
 * "Paid 28 Oct 2026 through Paystack": only when the receipt is dated later than Paystack was
 * paid (a locked month, the books' start, a sale that began later, a match from the queue after
 * a reversal). The buyer's PDF and email print it; null otherwise.
 */
export function paidThroughPaystackDay(
  s: Pick<ReceiptSnapshot, 'paidThroughPaystackOn' | 'receivedOn'>,
): string | null {
  return s.paidThroughPaystackOn && s.paidThroughPaystackOn !== s.receivedOn
    ? s.paidThroughPaystackOn
    : null
}
