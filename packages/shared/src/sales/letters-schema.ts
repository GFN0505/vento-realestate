import { z } from 'zod'
import { currency, isoDate } from '../common/schemas'
import { fxRateSource } from './subscriptions-schema'

// The letters' snapshots (Sales plan §2, decision 0037): everything a letter's PDF prints, frozen
// in the transaction that issues it, so branding, terms or a price list changing later never
// changes an issued letter. Buyer: name and address only (never phone, email or an ID).
// `version` is the snapshot's own schema version; a renderer refuses one it doesn't know.

const amount = z.string().regex(/^-?\d{1,14}\.\d{2}$/)
const hex = z.string().regex(/^#[0-9A-F]{6}$/)

export const LETTER_SNAPSHOT_VERSION = 1

/**
 * What every letter's snapshot shares (the letterhead, the parties, the unit and the terms), so
 * each letter kind extends it and the shared PDF parts and email headers read the same fields.
 */
export const letterHead = z.object({
  number: z.string(),
  letterVersion: z.number().int().min(1),
  subscriptionNumber: z.string(),
  issuedOn: isoDate,
  issuedByName: z.string(),
  brand: z.object({
    primary: hex,
    onPrimary: hex,
    accent: hex,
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
  buyer: z.object({ name: z.string(), address: z.string().nullable() }),
  unit: z.object({
    number: z.string(),
    typeName: z.string(),
    sizeSqm: z.string(),
    block: z.string().nullable(),
  }),
  project: z.object({ name: z.string(), location: z.string() }),
  /** "C of O granted", from Land; null when nothing is known. */
  titleStage: z.string().nullable(),
  terms: z.object({ body: z.string(), isPlaceholder: z.boolean() }),
})
export type LetterHead = z.infer<typeof letterHead>

export const letterOfOfferSnapshot = letterHead.extend({
  version: z.literal(LETTER_SNAPSHOT_VERSION),
  price: z.object({
    currency,
    listPrice: amount,
    discountAmount: amount,
    discountReason: z.string().nullable(),
    planName: z.string(),
    planChangePercent: z.string(),
    planChangeAmount: amount,
    contractPriceNgn: amount,
    contractPrice: amount,
    fx: z.object({ rate: z.string(), source: fxRateSource, date: isoDate }).nullable(),
    charges: z.array(z.object({ name: z.string(), amount, amountNgn: amount, due: z.string() })),
  }),
  deposit: z.object({ amount, dueOn: isoDate }),
  plan: z.object({ months: z.number().int(), firstInstalmentOn: isoDate.nullable() }),
  schedule: z.object({
    rows: z.array(
      z.object({ label: z.string(), dueOn: isoDate, amount, amountNgn: amount.nullable() }),
    ),
    total: amount,
    totalNgn: amount.nullable(),
  }),
  paymentInstructions: z.object({
    accounts: z.array(
      z.object({
        bankName: z.string(),
        accountName: z.string(),
        accountNumber: z.string(),
        /**
         * Finance slice 11 (decision 0088): the buyer's own Paystack virtual account, printed
         * first as "Your own account for payments". Absent on every bank account and on every
         * snapshot stored before the slice, so those parse and render as before.
         */
        kind: z.literal('virtual').optional(),
      }),
    ),
    narration: z.string(),
    /** No account to print yet: "Payment details will follow from our finance team." */
    missing: z.boolean(),
    /**
     * Three ways to get paid (B1, decision 0091): the payment reference ("SUB0142G") and the one
     * amount to send on the day it was drawn (overdue plus due today, else the next row). Absent
     * on every snapshot stored before, so those parse and draw as before. From B1 the buyer's own
     * account comes after the bank accounts in `accounts`; before, it came first.
     */
    reference: z.string().optional(),
    amountToSend: z
      .string()
      .regex(/^\d{1,12}\.\d{2}$/)
      .optional(),
  }),
})
export type LetterOfOfferSnapshot = z.infer<typeof letterOfOfferSnapshot>

/** The letter's first paragraph and the email's first line say the same thing. */
export const LETTER_PAYMENTS_MISSING = 'Payment details will follow from our finance team.'

/**
 * The allocation letter's snapshot (slice 6 plan §4): the letterhead, then what was paid when it
 * was issued, in the plan's currency (the NGN line and rate beside a foreign one).
 */
export const allocationLetterSnapshot = letterHead.extend({
  version: z.literal(LETTER_SNAPSHOT_VERSION),
  money: z.object({
    currency,
    contractPrice: amount,
    contractPriceNgn: amount,
    fx: z.object({ rate: z.string(), source: fxRateSource, date: isoDate }).nullable(),
    /** Contract price plus charges. */
    contractTotal: amount,
    /** As payments reads it (subscriptionMoney): held AML cash counts on the balance. */
    received: amount,
    /** Of the total, rounded down (100 only when fully paid). */
    percentPaid: z.number().int().min(0).max(100),
    /** Received less cash held for AML review: what the letter prints as paid. */
    cleared: amount,
    /** Cleared of the total, rounded down: the % the allocation was made at. */
    clearedPercentPaid: z.number().int().min(0).max(100),
    /** Cash held for AML review ("₦5,000,000.00 more is held for review."). */
    held: amount,
    balance: amount,
    nextDue: z.object({ dueOn: isoDate, amount }).nullable(),
    /** The Lagos day the figures were read. */
    asAt: isoDate,
  }),
})
export type AllocationLetterSnapshot = z.infer<typeof allocationLetterSnapshot>
