import {
  type Allocation,
  allocate,
  allocationDigest,
  type MatchPreview,
  type matchPreviewInput,
  subscriptionRef,
} from '@vento/shared'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { conflict, notFound } from '@/lib/errors'
import { type Books, firstOpenDay, queuedOn, queueMoneyIn, readBooks } from '@/modules/ledger/seam'
import { scheduleOf } from '@/modules/payments/money-read'
import { type MoneySubscription, subscriptionInScope } from '@/modules/payments/receipt-access'
import { allocatable, assertTakesMoney } from '@/modules/payments/receipt-parts'
import { assertQueueNaira, assertQueueOpen, type QueueRow, queueRowInScope } from './unmatched-row'

// The match panel's preview (Finance slice 13 plan §2 rule 6, §4): what **Match and issue
// receipt** would write for one open naira row on one sale, read without a lock. The allocation is
// the shared `allocate` on that sale, oldest due first, anything beyond its balance kept as credit
// on it; its digest comes back on submit, and resolve refuses a different one. The receipt is
// dated by matchDayFor (one rule for preview and resolve). `postsFrom` says where its debit comes
// from: suspense, opening balance equity (money inside the opening balances, owner §13 Q1), or
// `later` while the company's books haven't started.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member'>

/** Pure: the latest of the days, moved to the first day the books take (as is, without books). */
export function matchDay(books: Books | null, ...days: readonly string[]): string {
  // ISO days sort as text; the last is the latest.
  const on = [...days].sort().at(-1)
  if (!on) throw new Error('matchDay: no day')
  return books ? firstOpenDay(books, on) : on
}

/**
 * The day a (re-)matched receipt is dated: the first open day on or after the latest of the day
 * Paystack was paid, the day the sale began (a receipt never predates its sale) and the day the
 * money was last put back in the queue by a receipt's reversal (so suspense is never drawn
 * before the reversal credited it). The receipt still says when Paystack was paid: its page, and
 * the buyer's PDF and email when that day differs (`snapshot.paidThroughPaystackOn`). Who matched
 * it shows in the app only, never on the buyer's PDF or email.
 */
export async function matchDayFor(
  tx: DbOrTx,
  organizationId: string,
  row: QueueRow,
  books: Books | null,
  subscribedOn: string,
): Promise<string> {
  const queued = await queuedOn(tx, organizationId, row.id)
  return matchDay(books, row.receivedOn, subscribedOn, queued)
}

/** The sale to match to: in scope and in the row's company (NOT_FOUND otherwise), naira. */
export async function saleForRow(
  tx: DbOrTx,
  ctx: Ctx,
  row: QueueRow,
  subscriptionId: string,
): Promise<MoneySubscription> {
  const sale = await subscriptionInScope(tx, ctx, subscriptionId)
  if (sale.entityId !== row.entityId) throw notFound()
  return sale
}

/** Takes money, and in naira: Paystack money is naira (the row is, checked first). */
export function assertSaleTakes(s: MoneySubscription): void {
  assertTakesMoney(s)
  if (s.currency !== 'NGN') {
    throw conflict(
      'wrong_currency',
      `${subscriptionRef(s.number)} is in ${s.currency}. Paystack money is in naira, so match it to a naira sale.`,
    )
  }
}

/** The preview's figures from a sale's rows; shared with resolve so both agree to the kobo. */
export function previewOf(
  row: QueueRow,
  allocation: Allocation,
  receivedOn: string,
  postsFrom: MatchPreview['postsFrom'],
): MatchPreview {
  return {
    receivedOn,
    paidOn: row.receivedOn,
    lines: allocation.lines.map((l) => ({
      scheduleRowId: l.scheduleRowId,
      label: l.label,
      dueOn: l.dueOn,
      amount: l.amount,
      leftAfter: l.leftAfter,
    })),
    credit: allocation.credit,
    postsFrom,
    digest: allocationDigest(allocation),
  }
}

/** Suspense or opening equity once the books have started; `later` until then. */
export async function postsFromOf(
  tx: DbOrTx,
  organizationId: string,
  row: QueueRow,
  books: Books | null,
): Promise<MatchPreview['postsFrom']> {
  if (!books?.startedAt) return 'later'
  return queueMoneyIn(tx, organizationId, row.id, books)
}

export async function matchPreview(
  ctx: Ctx,
  input: z.output<typeof matchPreviewInput>,
  today: string,
): Promise<MatchPreview> {
  const db = ctx.db
  const row = await queueRowInScope(db, ctx, input.id)
  const sale = await saleForRow(db, ctx, row, input.subscriptionId)
  assertQueueOpen(row)
  assertQueueNaira(row)
  assertSaleTakes(sale)
  const books = await readBooks(db, ctx.organizationId, row.entityId, { lock: false })
  const receivedOn = await matchDayFor(db, ctx.organizationId, row, books, sale.subscribedOn)
  const rows = await scheduleOf(db, ctx.organizationId, sale.id, today)
  const allocation = allocate(allocatable(rows), row.amount)
  return previewOf(
    row,
    allocation,
    receivedOn,
    await postsFromOf(db, ctx.organizationId, row, books),
  )
}
