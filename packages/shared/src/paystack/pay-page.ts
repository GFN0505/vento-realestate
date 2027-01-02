import { Decimal, toMoneyString } from '../common/decimal'
import { dueDateText, moneyText } from '../payments/words'
import { PAY_LINK_MINIMUM } from './money-schema'

// Finance slice 12 PR 2 (plan §2 rule 13, §7 "Pay page"; decision 0090; owner Q4): what a card
// payment link's public page offers and says. The amount starts at what's due now (overdue rows
// and today's), else the next row's, and the buyer may change it from ₦100.00 (or the whole
// balance, when less is left) up to what's left on the sale. Pure, so the page, its tests and the web agree. "Company", never "entity".

/** The checkout statuses (plan §2 "Lifecycle"): open → paid | expired | failed; expired → paid only with its own transaction (0127). */
export const CHECKOUT_STATUSES = ['open', 'paid', 'expired', 'failed'] as const
export type CheckoutStatus = (typeof CHECKOUT_STATUSES)[number]

/** A schedule row as the pay page reads it. */
export type PayRow = { dueOn: string; amount: string; paid: string; voided: boolean }

/**
 * The least Paystack takes in one NGN transaction: ₦50.00 (Paystack's Supported Currencies page,
 * checked 30 Dec 2026; below it Initialize refuses). A balance under it is paid by transfer.
 */
export const PAYSTACK_NGN_MINIMUM = '50.00'

export type PayOffer =
  | { kind: 'nothing_due' }
  /** Money is owed, but less than a card can take: the page shows the bank details only. */
  | { kind: 'transfer_only'; balance: string }
  | {
      kind: 'payable'
      /** What the field starts at: due now, else the next row's, within `min` and `max`. */
      prefill: string
      /** "Due now", or "Next due 5 Jan 2027". */
      lead: { kind: 'due_now' } | { kind: 'next_due'; dueOn: string }
      /** The least a link takes: ₦100.00, or the whole balance when less than that is left. */
      min: string
      /** What's left on the sale: the most a link takes (Q4). */
      max: string
    }

const owing = (r: PayRow) => Decimal.max(0, new Decimal(r.amount).minus(r.paid))

/**
 * What the page offers on `today` (Lagos): nothing only when nothing is left, else the field's
 * starting amount and its limits. `balance` is the sale's remaining balance (the money read's).
 * With less than ₦100.00 left, the minimum is that balance, so money owed can always be paid
 * (owner Q4, as built in PR 2's fix pass); under Paystack's ₦50.00 floor, by transfer only.
 */
export function payOffer(rows: readonly PayRow[], balance: string, today: string): PayOffer {
  const max = new Decimal(balance)
  if (max.lte(0)) return { kind: 'nothing_due' }
  if (max.lt(PAYSTACK_NGN_MINIMUM)) return { kind: 'transfer_only', balance: toMoneyString(max) }
  const min = Decimal.min(max, PAY_LINK_MINIMUM)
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
  const prefill = Decimal.min(max, Decimal.max(min, amount))
  return {
    kind: 'payable',
    prefill: toMoneyString(prefill),
    lead,
    min: toMoneyString(min),
    max: toMoneyString(max),
  }
}

/**
 * The one rule for reading a typed amount, on the server and in the page's script alike: spaces
 * and commas go, then a leading naira sign ("₦", "N" or "NGN", any case) and a trailing dot; what
 * is left must be digits with up to two decimals. Nothing else is stripped: a letter or a minus
 * sign makes it unreadable. Returns the exact amount as a string, or null.
 */
export function readPayAmount(typed: string): string | null {
  const clean = typed
    .replace(/[\s,]/g, '')
    .replace(/^(₦|NGN|N)/i, '')
    .replace(/\.$/, '')
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(clean)) return null
  return toMoneyString(new Decimal(clean))
}

/** "2479167.5" → "2,479,167.50": the field's own display of an amount (no currency sign). */
export function groupedAmount(amount: string): string {
  const [whole = '0', part = '00'] = toMoneyString(new Decimal(amount)).split('.')
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${part}`
}

export type PayAmountCheck = { ok: true; amount: string } | { ok: false; message: string }

/** The amount the buyer typed (`readPayAmount`), from `min` to `max`. Never a float. */
export function checkPayAmount(typed: string, max: string, min = PAY_LINK_MINIMUM): PayAmountCheck {
  const amount = readPayAmount(typed)
  if (amount === null) return { ok: false, message: PAY_PAGE_WORDS.amountUnreadable }
  const value = new Decimal(amount)
  if (value.lt(min)) return { ok: false, message: PAY_PAGE_WORDS.belowMinimum(min) }
  if (value.gt(max)) return { ok: false, message: PAY_PAGE_WORDS.aboveBalance(max) }
  return { ok: true, amount }
}

/** "a•••@gmail.com": the done page never shows a buyer's whole email. */
export function maskedEmail(email: string): string {
  const at = email.lastIndexOf('@')
  if (at <= 0) return '•••'
  return `${email.slice(0, 1)}•••${email.slice(at)}`
}

const naira = (amount: string) => moneyText(amount, 'NGN')

/** Currencies by name, for the payment page's heading (falls back to the code). */
export const CURRENCY_NAMES: Readonly<Record<string, string>> = {
  NGN: 'Nigerian naira',
  USD: 'US dollars',
  GBP: 'British pounds',
  EUR: 'euros',
}

/** The pay page's words (plan §7 "Pay page"), sentence case, no exclamation marks. */
export const PAY_PAGE_WORDS = {
  title: (company: string) => `Pay ${company}`,
  errorTitle: (title: string) => `Error: ${title}`,
  dueNow: 'Due now',
  nextDue: (dueOn: string) => `Next due ${dueDateText(dueOn)}`,
  amountLabel: 'Amount to pay (₦)',
  amountHint: (min: string, max: string) =>
    new Decimal(min).eq(max)
      ? `Your balance on this unit is ${naira(max)}.`
      : `Between ${naira(min)} and ${naira(max)}, your balance on this unit.`,
  pay: (amount: string) => `Pay ${naira(amount)}`,
  payPlain: 'Pay',
  opening: 'Opening Paystack…',
  processor: 'Paystack processes this payment. Your receipt is emailed to you.',
  orTransfer: 'Or pay by transfer',
  bank: 'Bank',
  accountNumber: 'Account number',
  accountName: 'Account name',
  narration: 'Narration',
  copy: 'Copy',
  copied: 'Copied',
  nothingDue: (sale: string) => `Nothing is left to pay on ${sale}. Thank you.`,
  transferOnly: (balance: string) =>
    `${naira(balance)} is left on this sale. That's less than a card payment can take (${naira(PAYSTACK_NGN_MINIMUM)}), so please pay it by bank transfer.`,
  belowMinimum: (min: string) => `Enter at least ${naira(min)}.`,
  aboveBalance: (max: string) => `That's more than the ${naira(max)} left on this sale.`,
  amountUnreadable: 'Enter the amount in naira, for example 2,479,167.00.',
  startFailed:
    "Paystack couldn't start this payment. Nothing was charged. Try again in a few minutes.",
  receivedTitle: 'Payment received',
  received: (receipts: readonly string[], email: string) =>
    receipts.length > 1
      ? `Receipts ${receipts.join(', ')} are on their way to ${email}. You can close this page.`
      : `Receipt ${receipts[0] ?? ''} is on its way to ${email}. You can close this page.`,
  receivedHeld: (company: string, reference: string) =>
    `${company}'s finance team will be in touch about your receipt. Your reference is ${reference}.`,
  receivedClosed: (company: string, reference: string) =>
    `${company}'s finance team will be in touch to email your receipt or arrange a refund. Your reference is ${reference}.`,
  confirmingTitle: 'Confirming your payment',
  confirming:
    "We're confirming your payment with Paystack. You don't need to pay again. Your receipt will be emailed.",
  checkAgain: 'Check again',
  unconfirmedTitle: "We couldn't confirm this payment",
  unconfirmed: (company: string, reference: string) =>
    `If you were charged, contact ${company} with reference ${reference}.`,
  notCompletedTitle: 'Payment not completed',
  notCompleted: 'Nothing was charged. You can try again.',
  tryAgain: 'Try again',
  gone: 'This payment link is no longer available. Contact the company that sent it.',
  tooMany: 'Too many requests. Wait a minute, then try again.',
  failed: 'Something went wrong on our side. Try again in a few minutes.',
  checkFailed:
    "We couldn't check your payment just now. Don't pay again. Your receipt will be emailed once Paystack confirms it.",
  // Three ways to get paid B2 (plan §10 "Payment page"; decision 0091): the bank account first.
  payInto: 'Pay into our bank account',
  /** The bank section's heading: "Pay into one of our bank accounts", "Send British pounds (GBP) to our bank account". */
  bankHeading: (currency: string, many: boolean) => {
    const to = many ? 'one of our bank accounts' : 'our bank account'
    if (currency === 'NGN') return `Pay into ${to}`
    const name = CURRENCY_NAMES[currency]
    return `Send ${name ? `${name} (${currency})` : currency} to ${to}`
  },
  paymentReference: 'Payment reference',
  amount: 'Amount',
  putReference: 'Put the reference in the narration, so we can find your payment.',
  /** No account shown in the sale's currency: "{company} will send you the bank details." */
  detailsFollow: 'will send you the bank details.',
  dontPayYet: "Please don't pay until you have them.",
  /** The link's bank details differ from the first ones it showed (Lagos date). */
  detailsChanged: (day: string, company: string) =>
    `These bank details changed on ${dueDateText(day)}. If you didn't expect this, contact ${company} before you pay.`,
  /** The buyer has their own virtual account: said, never shown (it's named after them). */
  ownAccountToo: 'If your statement shows your own account number, you can pay into that too.',
  otherWays: 'Other ways to pay',
  byCard: 'Pay by card',
  /** Copy's status line, and what to do when the browser won't copy. */
  copiedWhat: (what: string) => `${what} copied`,
  copyByHand: 'Press and hold the text to copy it.',
  contactBy: (kind: string) => (kind === 'WhatsApp' ? 'Message us on WhatsApp' : 'Call us'),
  /** Starting a card payment got no answer in 8 seconds, or an error (plan §8.9). */
  cardDownTitle: "Paystack isn't answering",
  cardDown: "If your card was charged, don't pay again. We're checking.",
  cardDownBank: "If it wasn't, pay into our bank account below.",
  tryCardAgain: 'Try card again',
  /** Pay pressed while Vento Real Estate has Paystack paused (B6): nothing was started. */
  cardPausedTitle: "Card payments aren't available right now",
  cardPaused: 'Nothing was charged. Pay into our bank account below.',
  /** The same, on slice 12's card page (the payment page off): there's no bank account below. */
  cardPausedNoPage: (company: string) =>
    `Nothing was charged. Contact ${company} for their bank details.`,
} as const
