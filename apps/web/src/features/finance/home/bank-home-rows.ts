import { type FinanceHome, PAID_TWICE_WORDS, TRANSFER_NOTICE_WORDS } from '@vento/shared'
import type { HomeQueueItem } from '@/features/shell/home-queue'

/*
 * Finance home's bank-first items (three ways to get paid B4, plan §4 "Telling Finance", §8.8):
 * buyers' "I've sent it" waiting for Finance, and sales that may have been paid twice. Both come
 * after Unmatched money in and before anything dated: money a buyer says is in the bank is
 * looked at first.
 */

export const BANK_QUEUE_COPY = {
  transfersMeta: 'Buyers who say they sent a bank transfer',
  checkTransfers: 'Check transfers',
  waiting: 'Waiting',
  overThree: (n: number) => (n === 1 ? '1 over 3 days' : `${n} over 3 days`),
  paidTwiceMeta: 'Check the bank, then say what happened.',
  checkPayments: 'Check payments',
  toCheck: 'To check',
} as const

export type TransfersQueueRow = HomeQueueItem & { kind: 'transfers'; on: string }
export type PaidTwiceQueueRow = HomeQueueItem & { kind: 'paid-twice'; on: string }

/**
 * "3 transfers to check" · "Buyers who say they sent a bank transfer" (or, at a sale's limit,
 * "1 buyer can't tell you about more") · "1 over 3 days" in amber, else "Waiting" →
 * **Check transfers**.
 */
export function transfersQueueRow(
  t: NonNullable<FinanceHome['transfersToCheck']>,
): TransfersQueueRow {
  const meta: string[] = [BANK_QUEUE_COPY.transfersMeta]
  if (t.full > 0) meta.push(TRANSFER_NOTICE_WORDS.homeFull(t.full))
  return {
    kind: 'transfers',
    key: 'transfers',
    on: '',
    title: TRANSFER_NOTICE_WORDS.homeItem(t.count),
    meta: meta.join(' · '),
    due:
      t.stale > 0
        ? { text: BANK_QUEUE_COPY.overThree(t.stale), tone: 'amber' }
        : { text: BANK_QUEUE_COPY.waiting, tone: t.full > 0 ? 'amber' : 'slate' },
    action: BANK_QUEUE_COPY.checkTransfers,
  }
}

/** "1 sale may have been paid twice" · "Check the bank, then say what happened." · "To check" → **Check payments**. */
export function paidTwiceQueueRow(p: NonNullable<FinanceHome['paidTwice']>): PaidTwiceQueueRow {
  return {
    kind: 'paid-twice',
    key: 'paid-twice',
    on: '',
    title: PAID_TWICE_WORDS.homeItem(p.count),
    meta: BANK_QUEUE_COPY.paidTwiceMeta,
    due: { text: BANK_QUEUE_COPY.toCheck, tone: 'amber' },
    action: BANK_QUEUE_COPY.checkPayments,
  }
}

export function bankQueueRows(
  home: Pick<FinanceHome, 'transfersToCheck' | 'paidTwice'>,
): (TransfersQueueRow | PaidTwiceQueueRow)[] {
  return [
    ...(home.transfersToCheck ? [transfersQueueRow(home.transfersToCheck)] : []),
    ...(home.paidTwice ? [paidTwiceQueueRow(home.paidTwice)] : []),
  ]
}
