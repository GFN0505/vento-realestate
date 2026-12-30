import { Decimal, toMoneyString } from '../common/decimal'
import { dueDateText, moneyText } from '../payments/words'
import { PAY_LINK_MINIMUM } from './money-schema'

// Finance slice 12 PR 2 (plan §2 rule 13, §7 "Pay page"; decision 0090; owner Q4): what a card
// payment link's public page offers and says. The amount starts at what's due now (overdue rows
// and today's), else the next row's, and the buyer may change it from ₦100.00 up to what's left
// on the sale. Pure, so the page, its tests and the web agree. "Company", never "entity".

/** The checkout statuses (plan §2 "Lifecycle"): open → paid | expired | failed, all final. */
export const CHECKOUT_STATUSES = ['open', 'paid', 'expired', 'failed'] as const
export type CheckoutStatus = (typeof CHECKOUT_STATUSES)[number]

/** A schedule row as the pay page reads it. */
export type PayRow = { dueOn: string; amount: string; paid: string; voided: boolean }

export type PayOffer =
  | { kind: 'nothing_due' }
  | {
      kind: 'payable'
      /** What the field starts at: due now, else the next row's, never below ₦100 or above `max`. */
      prefill: string
      /** "Due now", or "Next due 5 Jan 2027". */
      lead: { kind: 'due_now' } | { kind: 'next_due'; dueOn: string }
      /** What's left on the sale: the most a link takes (Q4). */
      max: string
    }

const owing = (r: PayRow) => Decimal.max(0, new Decimal(r.amount).minus(r.paid))

/**
 * What the page offers on `today` (Lagos): nothing when less than ₦100 is left, else the field's
 * starting amount and the cap. `balance` is the sale's remaining balance (the money read's).
 */
export function payOffer(rows: readonly PayRow[], balance: string, today: string): PayOffer {
  const max = new Decimal(balance)
  if (max.lt(PAY_LINK_MINIMUM)) return { kind: 'nothing_due' }
  const live = rows.filter((r) => !r.voided && owing(r).gt(0))
  const dueNow = live
    .filter((r) => r.dueOn <= today)
    .reduce((s, r) => s.plus(owing(r)), new Decimal(0))
  const next = live
    .filter((r) => r.dueOn > today)
    .sort((a, b) => (a.dueOn < b.dueOn ? -1 : a.dueOn > b.dueOn ? 1 : 0))[0]
  const [amount, lead]: [Decimal, Extract<PayOffer, { kind: 'payable' }>['lead']] = dueNow.gt(0)
    ? [dueNow, { kind: 'due_now' }]
    : next
      ? [owing(next), { kind: 'next_due', dueOn: next.dueOn }]
      : [max, { kind: 'due_now' }]
  const prefill = Decimal.min(max, Decimal.max(PAY_LINK_MINIMUM, amount))
  return { kind: 'payable', prefill: toMoneyString(prefill), lead, max: toMoneyString(max) }
}

export type PayAmountCheck = { ok: true; amount: string } | { ok: false; message: string }

/**
 * The amount the buyer typed: digits with optional commas and up to two decimals ("2,479,167" or
 * "2479167.50"), from ₦100.00 to `max`. Read with the decimal library only, never a float.
 */
export function checkPayAmount(typed: string, max: string): PayAmountCheck {
  const clean = typed.trim().replace(/^₦/, '').replace(/,/g, '')
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(clean)) {
    return { ok: false, message: PAY_PAGE_WORDS.amountUnreadable }
  }
  const value = new Decimal(clean)
  if (value.lt(PAY_LINK_MINIMUM)) return { ok: false, message: PAY_PAGE_WORDS.belowMinimum }
  if (value.gt(max)) return { ok: false, message: PAY_PAGE_WORDS.aboveBalance(max) }
  return { ok: true, amount: toMoneyString(value) }
}

/** "a•••@gmail.com": the done page never shows a buyer's whole email. */
export function maskedEmail(email: string): string {
  const at = email.lastIndexOf('@')
  if (at <= 0) return '•••'
  return `${email.slice(0, 1)}•••${email.slice(at)}`
}

/** The pay page's words (plan §7 "Pay page"), sentence case, no exclamation marks. */
export const PAY_PAGE_WORDS = {
  title: (company: string) => `Pay ${company}`,
  dueNow: (amount: string) => `Due now ${moneyText(amount, 'NGN')}`,
  nextDue: (dueOn: string, amount: string) =>
    `Next due ${dueDateText(dueOn)} · ${moneyText(amount, 'NGN')}`,
  amountLabel: 'Amount to pay (₦)',
  amountHint: (max: string) =>
    `From ₦100.00 up to ${moneyText(max, 'NGN')}, what's left on this sale.`,
  pay: (amount: string) => `Pay ${moneyText(amount, 'NGN')}`,
  processor: 'Paystack processes this payment. Your receipt is emailed to you.',
  orTransfer: 'Or pay by transfer',
  nothingDue: (sale: string) => `Nothing is left to pay on ${sale}. Thank you.`,
  belowMinimum: 'Enter at least ₦100.00.',
  aboveBalance: (max: string) => `That's more than the ${moneyText(max, 'NGN')} left on this sale.`,
  amountUnreadable: 'Enter the amount in naira, for example 2,479,167.00.',
  startFailed:
    "Paystack couldn't start this payment. Nothing was charged. Try again in a few minutes.",
  receivedTitle: 'Payment received',
  received: (amount: string, receipt: string, email: string) =>
    `${moneyText(amount, 'NGN')} · Your receipt ${receipt} is on its way to ${email}.`,
  receivedHeld: (amount: string) =>
    `${moneyText(amount, 'NGN')} · Our finance team will match it to your sale and email your receipt.`,
  confirmingTitle: 'Confirming your payment',
  confirming: "We're confirming your payment with Paystack. Your receipt will be emailed.",
  notCompletedTitle: 'Payment not completed',
  notCompleted: 'Nothing was charged. You can try again.',
  tryAgain: 'Try again',
  gone: 'This payment link is no longer available. Contact the company that sent it.',
  tooMany: 'Too many requests. Wait a minute, then try again.',
  failed: 'Something went wrong on our side. Try again in a few minutes.',
} as const
