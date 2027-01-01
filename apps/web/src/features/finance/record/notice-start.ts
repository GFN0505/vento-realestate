import {
  accountTail,
  dueDateText,
  moneyText,
  type ReceiptDraft,
  type TransferNoticeItem,
} from '@vento/shared'
import { amountOf, type RecordValues } from './record-values'

/*
 * Record receipt opened from a buyer's transfer notice (three ways to get paid B4, plan §10):
 * filled from what the buyer told us and the account the page showed them. Finance may change
 * any of it, the amount too (the buyer may have mistyped; decision 2 of B3a): the tick names the
 * amount being recorded, and the server keeps both.
 */

/** The sheet's start: the notice's amount, day, reference, and the account it was shown. */
export function noticeStart(
  d: ReceiptDraft,
  n: TransferNoticeItem,
  base: RecordValues,
): RecordValues {
  // The same number can sit at two banks: the account is its bank and number together.
  const shown = new Set(n.shown.accounts.map((a) => `${a.bankName}|${a.accountNumber}`))
  const account = d.accounts.find((a) => shown.has(`${a.bankName}|${a.accountNumber}`))
  // A receipt can't be dated before its sale; the buyer's day can be (a deposit sent early).
  // ISO days compare as text (Math.max would read them as numbers).
  const receivedOn = [n.sentOn, d.subscription.createdOn].sort()[1] ?? n.sentOn
  return {
    ...base,
    amount: n.amount,
    receivedOn,
    method: d.currency === 'NGN' ? 'bank_transfer' : 'foreign_transfer',
    collectionAccountId: account?.id ?? base.collectionAccountId,
    bankReference: n.bankReference ?? '',
  }
}

/** "I’ve seen ₦2,479,167.00 in Wema Bank ··6789": the amount being recorded, in the account picked. */
export function seenWords(
  d: ReceiptDraft,
  v: Pick<RecordValues, 'amount' | 'collectionAccountId'>,
) {
  const amount = amountOf(v)
  const account = d.accounts.find((a) => a.id === v.collectionAccountId)
  const money = amount ? moneyText(amount, d.currency) : 'this money'
  const where = account ? `${account.bankName} ${accountTail(account.accountNumber)}` : 'the bank'
  return `I’ve seen ${money} in ${where}`
}

const first = (name: string) => name.split(' ')[0] ?? name

/**
 * The line over the fields: what the buyer says they sent (a claim until the bank shows it), and
 * what differs: a date moved to the sale's day, a notice marked not in the bank, another amount.
 */
export function noticeLines(
  n: TransferNoticeItem,
  v: Pick<RecordValues, 'amount' | 'receivedOn'>,
  d: Pick<ReceiptDraft, 'currency' | 'subscription'>,
): string[] {
  const told = moneyText(n.amount, n.currency)
  const buyer = first(n.subscription.buyerName)
  const lines = [`${buyer} says they sent ${told} on ${dueDateText(n.sentOn)}.`]
  const saleDay = d.subscription.createdOn
  if (n.sentOn < saleDay && v.receivedOn === saleDay)
    lines.push(`Dated ${dueDateText(saleDay)}, the day the sale was made.`)
  if (n.status === 'not_seen')
    lines.push('It was marked not in the bank. Record it if the money has turned up.')
  const amount = amountOf(v)
  if (amount && amount !== n.amount)
    lines.push(`${buyer} said ${told}. You’re recording ${moneyText(amount, d.currency)}.`)
  return lines
}
