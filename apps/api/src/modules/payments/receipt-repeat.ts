import { Decimal, receiptRef, toMoneyString } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { receiptAllocations, receipts, subscriptions } from '@/db/schema'
import { conflict } from '@/lib/errors'

// Record receipt is idempotent on the sheet's `requestKey` (a retry after a dropped connection
// must never record the money twice). Looked up after the subscription lock, so a retry that
// raced the first send reads it committed. A repeat sends no second email.

export type RepeatCore = {
  receiptId: string
  number: string
  held: boolean
  credit: string
  emailReceipt: false
  subscriptionStatus: string
}

export async function repeatOf(
  tx: DbOrTx,
  organizationId: string,
  subscriptionId: string,
  requestKey: string | null | undefined,
): Promise<RepeatCore | null> {
  if (!requestKey) return null
  const [r] = await tx
    .select({
      id: receipts.id,
      number: receipts.number,
      status: receipts.status,
      amount: receipts.amount,
      subscriptionId: receipts.subscriptionId,
      subscriptionStatus: subscriptions.status,
      allocated: sql<string>`(select coalesce(sum(${receiptAllocations.amount}), 0)::text
        from ${receiptAllocations}
        where ${receiptAllocations.organizationId} = ${receipts.organizationId}
          and ${receiptAllocations.receiptId} = ${receipts.id})`,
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
  if (r.subscriptionId !== subscriptionId) throw keyReused()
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
