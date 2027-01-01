import { z } from 'zod'
import { currency, id, isoDate, paginated, paginationInput } from '../common/schemas'
import { hasHiddenCharactersInText } from '../common/text'

// Paid twice checks (three ways to get paid, plan §3, §6 M2, §8.8): two payments on one sale
// that look like the same money. Raised, in the transaction that records the second, when a
// Paystack receipt and a bank or foreign transfer receipt on one sale have the same amount within
// 7 days (either order), or a Paystack receipt lands while a buyer's "I've sent it" for the same
// amount waits on the sale. Both payments are kept, the second is credit on the sale, nothing is
// refunded. Finance checks it once and says what happened; that changes no money.

export const PAID_TWICE_STATUSES = ['open', 'checked'] as const
export type PaidTwiceStatus = (typeof PAID_TWICE_STATUSES)[number]
export const paidTwiceStatus = z.enum(PAID_TWICE_STATUSES)

/** Receipts this many days apart or fewer (by the day each is dated) are a pair. */
export const PAID_TWICE_DAYS = 7

export const PAID_TWICE_OUTCOMES = ['two_payments', 'same_money', 'other'] as const
export type PaidTwiceOutcome = (typeof PAID_TWICE_OUTCOMES)[number]
export const paidTwiceOutcome = z.enum(PAID_TWICE_OUTCOMES)

export const PAID_TWICE_NOTE_MIN = 3
export const PAID_TWICE_NOTE_MAX = 300

/** B4's picker: what Finance found. None of them moves money. */
export const PAID_TWICE_OUTCOME_WORDS: Readonly<Record<PaidTwiceOutcome, string>> = {
  two_payments: 'The buyer paid twice. The second payment stays as credit on the sale.',
  same_money: 'One payment was recorded twice. Reverse the wrong receipt.',
  other: 'Something else (say what)',
}

export const PAID_TWICE_WORDS = {
  /** Finance's home: "1 sale may have been paid twice". */
  homeItem: (n: number) =>
    n === 1 ? '1 sale may have been paid twice' : `${n} sales may have been paid twice`,
  badge: 'Paid twice?',
} as const

const amount = z.string().regex(/^\d{1,12}\.\d{2}$/)

export const listPaidTwiceInput = paginationInput.extend({
  /** The company (location filter); intersected with the member's companies. */
  entityId: id.optional(),
  status: paidTwiceStatus.default('open'),
  /** The checks on one sale (the sale page). */
  subscriptionId: id.optional(),
})

const paidReceipt = z.object({
  id,
  /** "RCT-0207". */
  number: z.string(),
  receivedOn: isoDate,
  /** Recorded from a Paystack payment (card, the buyer's own account, the queue's Match). */
  throughPaystack: z.boolean(),
})

export const paidTwiceRow = z.object({
  id,
  company: z.object({ id, name: z.string() }),
  subscription: z.object({
    id,
    number: z.string(),
    unitNumber: z.string(),
    projectName: z.string(),
    buyerName: z.string(),
  }),
  amount,
  currency,
  /** The receipt that was there first (for a notice: the Paystack receipt). */
  first: paidReceipt,
  /** The receipt that raised it; null when it was raised against a waiting notice. */
  second: paidReceipt.nullable(),
  /** The buyer's "I've sent it" that was waiting for the same amount. */
  notice: z.object({ id, sentOn: isoDate }).nullable(),
  status: paidTwiceStatus,
  outcome: paidTwiceOutcome.nullable(),
  note: z.string().nullable(),
  checkedBy: z.string().nullable(),
  checkedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
})
export type PaidTwiceRow = z.infer<typeof paidTwiceRow>

export const paidTwiceList = paginated(paidTwiceRow)
export type PaidTwiceList = z.infer<typeof paidTwiceList>

export const checkPaidTwiceInput = z
  .strictObject({
    id,
    outcome: paidTwiceOutcome,
    note: z
      .string()
      .trim()
      .min(PAID_TWICE_NOTE_MIN, { message: 'Say what you found, in a few words' })
      .max(PAID_TWICE_NOTE_MAX, { message: `Keep it under ${PAID_TWICE_NOTE_MAX} characters` })
      .refine((v) => !hasHiddenCharactersInText(v), {
        message: 'Remove hidden characters, like tabs',
      })
      .nullish(),
  })
  .refine((v) => v.outcome !== 'other' || Boolean(v.note), {
    path: ['note'],
    message: 'Say what you found',
  })
export type CheckPaidTwiceInput = z.infer<typeof checkPaidTwiceInput>

/** A buyer's attached bank receipt: a 5-minute download link. */
export const transferProofInput = z.strictObject({ id })
export const transferProofLink = z.object({ url: z.string(), expiresAt: z.iso.datetime() })
