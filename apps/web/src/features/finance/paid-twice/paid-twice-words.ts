import {
  dueDateText,
  moneyText,
  PAID_TWICE_OUTCOME_WORDS,
  PAID_TWICE_OUTCOMES,
  type PaidTwiceRow,
} from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'

/*
 * Paid twice?'s words (three ways to get paid B4, plan §8.8). Two payments on one sale that
 * look like the same money: both are kept, nothing is refunded, and checking moves no money.
 */

export const PAID_TWICE_COPY = {
  title: 'Paid twice?',
  sheetTitle: 'Sales that may have been paid twice',
  intro:
    'Money may have been paid twice. Check the bank before you say what happened. A buyer’s transfer isn’t money until you record it.',
  markChecked: 'Mark checked',
  marking: 'Saving…',
  cancel: 'Cancel',
  outcomeLabel: 'What did you find?',
  noteLabel: 'Note',
  noteOptional: 'Note (optional)',
  noteHint: 'Only your team sees this.',
  reverseHint: 'Reverse the receipt that was recorded by mistake. It goes for approval as usual.',
  checkedToast: 'Marked checked',
  empty: 'No sales to check. Payments that look like the same money show here.',
  loadError: 'These checks couldn’t load. Check your connection and try again.',
  noticeSide: 'Buyer says (not confirmed)',
  openNotice: 'Open transfer',
  /** *The buyer paid twice*, when one side is only what the buyer told us. */
  noticeTwice: 'The buyer paid twice. Record their transfer as a receipt when you see it.',
  /** The toast when someone else checked it first; the server's words stay in the list. */
  checkedByOther: 'Someone else already checked this.',
} as const

/** The three outcomes; against a notice, *the buyer paid twice* says to record the transfer. */
export function outcomeOptions(c: Pick<PaidTwiceRow, 'second'>) {
  return PAID_TWICE_OUTCOMES.map((value) => ({
    value,
    label:
      value === 'two_payments' && c.second === null
        ? PAID_TWICE_COPY.noticeTwice
        : PAID_TWICE_OUTCOME_WORDS[value],
  }))
}

export type PairSide = {
  key: string
  label: string
  /** "RCT-0207", or the buyer's notice. */
  what: string
  day: string
  method: string
  receiptId: string | null
  /** The buyer's "I've sent it": a claim, opened in Transfers to check. */
  noticeId: string | null
}

/**
 * The two payments side by side: the one there first, and the one that raised it (a receipt, or
 * the buyer's "I've sent it" still waiting).
 */
export function pairOf(c: PaidTwiceRow): [PairSide, PairSide] {
  const side = (r: NonNullable<PaidTwiceRow['second']>, label: string): PairSide => ({
    key: r.id,
    label,
    what: r.number,
    day: dueDateText(r.receivedOn),
    method: r.throughPaystack ? 'Through Paystack' : 'Bank transfer',
    receiptId: r.id,
    noticeId: null,
  })
  const first = side(c.first, 'First')
  if (c.second) return [first, side(c.second, 'Second')]
  return [
    first,
    {
      key: c.notice?.id ?? 'notice',
      label: PAID_TWICE_COPY.noticeSide,
      what: 'I’ve sent it',
      day: c.notice ? dueDateText(c.notice.sentOn) : '',
      method: 'Bank transfer',
      receiptId: null,
      noticeId: c.notice?.id ?? null,
    },
  ]
}

/** "₦2,479,167.00 · SUB-0142 · Adaeze Okonkwo". */
export const checkTitle = (c: PaidTwiceRow) =>
  `${moneyText(c.amount, c.currency)} · ${c.subscription.number} · ${c.subscription.buyerName}`

/** "Checked by Aisha Bello · 2 Jan 2027". */
export const checkedText = (c: PaidTwiceRow) =>
  c.checkedBy && c.checkedAt ? `Checked by ${c.checkedBy} · ${formatDate(c.checkedAt)}` : null
