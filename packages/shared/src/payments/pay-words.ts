import type { Currency } from '../common/schemas'
import {
  PAYSTACK_PROCESSOR_NOTICE_LINE,
  VIRTUAL_ACCOUNT_MATCHED,
  virtualAccountLine,
} from '../paystack/paystack-words'
import { moneyText } from './words'

// How documents say where to pay (three ways to get paid, plan §3 rules 1 and 4; decision 0091):
// the bank accounts lead, the buyer's own Paystack account follows, with the amount to send and
// the payment reference (payment-reference.ts). Documents issued before keep their own words.

/** "Payment reference: SUB0142G. Put it in the narration, so we can find your payment." */
export const paymentReferenceLine = (reference: string) =>
  `Payment reference: ${reference}. Put it in the narration, so we can find your payment.`

/** B2: under *How to pay* on new statements, when the sale's link opens the payment page. */
export const payOnlineAt = (url: string) => `Pay online: ${url}`

/** The heading above the buyer's own account when it follows the company's bank accounts. */
export const OWN_ACCOUNT_AFTER_BANKS = 'Or use your own account for payments'

/** "Amount to send: ₦2,479,167.00". */
export const amountToSendLine = (amount: string, currency: Currency) =>
  `Amount to send: ${moneyText(amount, currency)}`

type Bank = { bankName: string; accountNumber: string; accountName: string }

/**
 * A message's pay line: "Pay ₦2,479,167.00 to Wema Bank 0123456789 (Victoria Gardens Dev. Ltd).
 * Payment reference: SUB0142G." A foreign sale pays "by foreign transfer to Access Bank GBP …".
 */
export function bankPayLine(
  a: Bank,
  o: { currency: Currency; amount: string | null; reference: string },
): string {
  const sum = o.amount ? ` ${moneyText(o.amount, o.currency)}` : ''
  // The currency beside the bank, as before B1, unless the account's bank name already ends in it.
  const bank =
    o.currency === 'NGN' || a.bankName.endsWith(` ${o.currency}`)
      ? a.bankName
      : `${a.bankName} ${o.currency}`
  const to =
    o.currency === 'NGN'
      ? `to ${bank} ${a.accountNumber}`
      : `by foreign transfer to ${bank} ${a.accountNumber}`
  return `Pay${sum} ${to} (${a.accountName}). Payment reference: ${o.reference}.`
}

/** "Or use your own account for payments: Wema Bank · 9930000737 · VENTO/ADAEZE OKONKWO." */
export const ownAccountAfterLine = (a: Bank) =>
  `${OWN_ACCOUNT_AFTER_BANKS}: ${a.bankName} · ${a.accountNumber} · ${a.accountName}.`

/** A message's pay lines (reminders, the new-schedule email): the bank account, then the own one. */
export function bankFirstPayLines(o: {
  bank: Bank | null
  own: Bank | null
  currency: Currency
  amount: string | null
  reference: string
  /** "Payment details will follow from our finance team." */
  missing: string
}): string[] {
  const { bank, own } = o
  const out = bank ? [bankPayLine(bank, o)] : own ? [] : [o.missing]
  if (own) {
    const lead = bank ? ownAccountAfterLine(own) : virtualAccountLine(own)
    out.push(`${lead} ${VIRTUAL_ACCOUNT_MATCHED} ${PAYSTACK_PROCESSOR_NOTICE_LINE}`)
  }
  return out
}
