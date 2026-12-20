import { Decimal, receiptRef, toMoneyString } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { receiptAllocations, receipts, subscriptions } from '@/db/schema'
import { conflict } from '@/lib/errors'
import { allocationNotMoved } from './allocations-sql'

// Record receipt is idempotent on the sheet's `requestKey` (a retry after a dropped connection
// must never record the money twice). Looked up after the subscription lock, so a retry that
// raced the first send reads it committed. A repeat sends no second email. The key only repeats
// the same money: another subscription, amount, currency, account or day is `request_key_reused`
// (review, PR 7), so a stale key can never pass off a different receipt as recorded.

export type RepeatCore = {
  receiptId: string
  number: string
  held: boolean
  credit: string
  emailReceipt: false
  subscriptionStatus: string
}

export type RepeatFacts = {
  subscriptionId: string
  requestKey?: string | null | undefined
  /** As parsed: "29750000.00". */
  amount: string
  currency: string
  collectionAccountId: string
  receivedOn: string
}

export async function repeatOf(
  tx: DbOrTx,
  organizationId: string,
  facts: RepeatFacts,
): Promise<RepeatCore | null> {
  const { requestKey } = facts
  if (!requestKey) return null
  const [r] = await tx
    .select({
      id: receipts.id,
      number: receipts.number,
      status: receipts.status,
      amount: receipts.amount,
      currency: receipts.currency,
      collectionAccountId: receipts.collectionAccountId,
      receivedOn: receipts.receivedOn,
      subscriptionId: receipts.subscriptionId,
      subscriptionStatus: subscriptions.status,
      allocated: sql<string>`(select coalesce(sum(${receiptAllocations.amount}), 0)::text
        from ${receiptAllocations}
        where ${receiptAllocations.organizationId} = ${receipts.organizationId}
          and ${receiptAllocations.receiptId} = ${receipts.id} and ${allocationNotMoved()})`,
    })
    .from(receipts)
    .innerJoin(
      subscriptions,
      and(
        eq(subscriptions.organizationId, receipts.organizationId),
        eq(subscriptions.id, receipts.subscriptionId),
      ),
    )
    .where(and(eq(receipts.organizationId, organizationId), eq(receipts.requestKey, requestKey)))
  if (!r) return null
  const same =
    r.subscriptionId === facts.subscriptionId &&
    new Decimal(r.amount).eq(facts.amount) &&
    r.currency === facts.currency &&
    r.collectionAccountId === facts.collectionAccountId &&
    r.receivedOn === facts.receivedOn
  if (!same) throw keyReused()
  return {
    receiptId: r.id,
    number: receiptRef(r.number ?? 0),
    held: r.status === 'held',
    credit: toMoneyString(new Decimal(r.amount).minus(r.allocated)),
    emailReceipt: false,
    subscriptionStatus: r.subscriptionStatus,
  }
}

export function keyReused() {
  return conflict(
    'request_key_reused',
    'This was already used to record another receipt. Open Record receipt again.',
  )
}
