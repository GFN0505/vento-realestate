import { z } from 'zod'
import { currency, id, isoDate } from '../common/schemas'
import { FX_RATE_SOURCES, SUBSCRIPTION_STATUSES } from '../sales/catalog'
import { letterHead } from '../sales/letters-schema'
import { INSTALMENT_STATUSES } from './catalog'
import { payOnlineAt } from './pay-words'
import { RECEIPT_METHODS } from './receipts-catalog'

// The statement of account (payments slice 4, Sales slice 7 plan §4): what one sale's statement
// prints, drawn from the money read when asked and never stored (question 12: it is reproducible
// from the data; each issue is audited). In the developer's branding (decision 0045). The buyer
// appears by name and address only; never their email, phone or an ID.
//
// Tipping-off: cash held for AML review reads "Payment received · receipt to follow", and nothing
// on a statement says why (Money Laundering (Prevention and Prohibition) Act 2022: the buyer
// must not learn a payment is under review). A test keeps AML words out of the PDF and email.

export const STATEMENT_VERSION = 1

const amount = z.string().regex(/^-?\d{1,14}\.\d{2}$/)

/**
 * A receipt's line on a statement: `counted` (issued, counts), `to_follow` (counts on the
 * balance, its receipt not issued yet), `reversed` (struck through; no longer counts).
 */
export const STATEMENT_RECEIPT_STATES = ['counted', 'to_follow', 'reversed'] as const
export type StatementReceiptState = (typeof STATEMENT_RECEIPT_STATES)[number]

export const statementSnapshot = z.object({
  version: z.literal(STATEMENT_VERSION),
  /** Lagos day the statement was drawn: every status and overdue figure is as at this day. */
  asAt: isoDate,
  subscriptionNumber: z.string(),
  saleStatus: z.enum(SUBSCRIPTION_STATUSES),
  brand: letterHead.shape.brand,
  company: letterHead.shape.company,
  buyer: z.object({ name: z.string(), address: z.string().nullable() }),
  unit: z.object({ number: z.string() }),
  project: z.object({ name: z.string(), location: z.string() }),
  plan: z.object({ name: z.string() }),
  /** The plan's currency: every amount below is in it. */
  currency,
  /** The sale's own fixed rate, for a foreign plan. */
  fx: z.object({ rate: z.string(), source: z.enum(FX_RATE_SOURCES), date: isoDate }).nullable(),
  summary: z.object({
    contractTotal: amount,
    received: amount,
    balance: amount,
    credit: amount,
    nextDue: z.object({ dueOn: isoDate, amount }).nullable(),
    overdue: z
      .object({ amount, since: isoDate, days: z.number().int().min(1), rows: z.number().int() })
      .nullable(),
  }),
  schedule: z.array(
    z.object({
      label: z.string(),
      dueOn: isoDate,
      amount,
      paid: amount,
      status: z.enum(INSTALMENT_STATUSES),
      /** The paid part of a row a reschedule split: prints "Instalment 3 (part)" (decision 0054). */
      part: z.boolean(),
    }),
  ),
  /**
   * Sales slice 8: the Lagos day of the sale's latest reschedule, or null; null again once a
   * payment lands after it (owner, 23 Dec 2026). The schedule above is the current one only (rows
   * a reschedule replaced are never listed, spec *Buyer notice*).
   */
  revisedOn: isoDate.nullable(),
  /**
   * Oldest first. Held cash has no number until its receipt goes out; cash held and then reversed
   * without a receipt never counted and is left off. Strict: a line carries nothing else (no hold
   * reason, no status), so nothing about a review can reach a renderer.
   */
  receipts: z.array(
    z.strictObject({
      number: z.string().nullable(),
      receivedOn: isoDate,
      method: z.enum(RECEIPT_METHODS).nullable(),
      amount,
      currency,
      state: z.enum(STATEMENT_RECEIPT_STATES),
      reversedOn: isoDate.nullable(),
    }),
  ),
  /** Paid before Vento Real Estate (an imported sale), as at its date. */
  opening: z.object({ amount, asAt: isoDate }).nullable(),
  /**
   * Sales slice 7: how the sale ended and what is owed back (decision 0051); null while open.
   * Never the reason or the note: those are the developer's.
   */
  ending: z
    .object({
      kind: z.enum(['cancelled', 'defaulted']),
      endedOn: isoDate,
      refund: z.object({ due: amount, refunded: amount, outstanding: amount }).nullable(),
    })
    .nullable(),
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
    /**
     * Finance slice 12 (decision 0090): the sale's card payment link, printed "Pay by card".
     * Absent on snapshots stored before it and whenever the sale can't take card money.
     */
    payUrl: z.string().url().optional(),
    /** B2: `payUrl` opens the payment page, printed "Pay online". Absent before ("Pay by card"). */
    payPage: z.literal(true).optional(),
  }),
})
export type StatementSnapshot = z.infer<typeof statementSnapshot>

export const statementInput = z.strictObject({ subscriptionId: id })
export const emailStatementInput = z.strictObject({ subscriptionId: id })
/** `skipped`: not allowed to send here (the staging allow-list), as letters report it. */
export const emailStatementOutput = z.object({ emailed: z.enum(['sent', 'failed', 'skipped']) })

/** Statement emails to one sale per Lagos day, whoever sends them (a buyer isn't flooded). */
export const STATEMENT_EMAILS_PER_DAY = 3

/** The statement's words, shared by the PDF and the email. */
export const STATEMENT_WORDS = {
  title: 'Statement of account',
  /** Held cash: counts on the balance; never says why its receipt is waiting. */
  toFollow: 'Payment received · receipt to follow',
  reversed: (on: string) => `Reversed ${on}`,
  /** An imported sale's opening position: what was paid before records here began. */
  opening: (asAt: string) => `Paid to date as at ${asAt}`,
  noReceipts: 'No payments received yet.',
  /** Finance slice 12 (decision 0090): under How to pay, when the sale has a card link. */
  payByCard: (url: string) => `Pay by card: ${url}`,
  /** B2: the link opens the payment page (bank account first, card among the other ways). */
  payOnline: payOnlineAt,
  noEmail: 'The buyer has no email address. Add one, or download the statement and share it.',
  recentlySent: `${STATEMENT_EMAILS_PER_DAY} statements already went to this buyer today.`,
} as const
