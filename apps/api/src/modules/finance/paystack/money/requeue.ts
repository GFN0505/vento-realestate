import {
  moneyText,
  type ReversalReason,
  receiptRef,
  requeuesOnReversal,
  UNMATCHED_REASON_LABELS,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { unmatchedMoney } from '@/db/schema'
import { recordAudit } from '@/modules/audit/audit.service'
import { post } from '@/modules/ledger/seam'
import { UNMATCHED_TARGET } from './unmatched'

// A receipt that came through Paystack, reversed for the wrong sale, the wrong amount or another
// reason (shared `requeuesOnReversal`), puts its money back in Unmatched money in (Finance slice
// 13 plan §2 rule 10, decision 0093; owner, 31 Dec 2026), in the reversal's approving
// transaction. Recalled by the bank and recorded twice reverse out of Paystack clearing as
// before (the money left, or was never there twice), and AML review never goes back to the queue,
// so nobody can quietly match again what a checker reversed (owner, 31 Dec 2026). Lock order:
// `holdForReversal` runs right after the receipt's FOR UPDATE, before the reversal posts (the
// journal counter), as storeSettlement and resolve take theirs (the transaction, the row, then
// the posting); the requeue itself runs after the posting:
//  - matched from the queue (`unmatched_money_id`): that row goes resolved → open, its resolved
//    columns cleared (0131 lets it only once the receipt has a reversal). The reversal mirrors
//    the matched entry, back into suspense (or opening balance equity, where it came from).
//  - any other Paystack receipt: a new open row, reason `receipt_reversed`, for the receipt's
//    amount on the same transaction (several receipts of one payment each get their own when
//    reversed), naming the buyer and sale it was on. The reversal posts `reversed_to_suspense`
//    (Dr 2200 / Cr 2290), so this row posts nothing: Paystack clearing is untouched.
// Either way the money can be matched again, to the right sale. Nothing else is touched.

export type Requeued = { kind: 'reopened' | 'queued'; unmatchedId: string } | null

type ReceiptRow = {
  id: string
  number: number | null
  entity_id: string
  subscription_id: string
  contact_id: string
  amount: string
  paystack_transaction_id: string | null
  unmatched_money_id: string | null
  received_on: string | null
}

type Actor = { userId: string; name: string }

async function receiptOf(tx: DbOrTx, organizationId: string, receiptId: string) {
  const result = await tx.execute<ReceiptRow>(sql`
    select r.id, r.number, r.entity_id, r.subscription_id, r.contact_id, r.amount::text as amount,
      r.paystack_transaction_id, r.unmatched_money_id, t.received_on::text as received_on
    from receipts r
    left join paystack_transactions t on t.organization_id = r.organization_id
      and t.id = r.paystack_transaction_id
    where r.organization_id = ${organizationId} and r.id = ${receiptId}`)
  return result.rows[0] ?? null
}

async function reopen(
  tx: DbOrTx,
  organizationId: string,
  r: ReceiptRow & { unmatched_money_id: string },
  actor: Actor,
): Promise<Requeued> {
  const done = await tx.execute<{ amount: string }>(sql`
    update unmatched_money set status = 'open', resolved_receipt_id = null,
      resolved_by_user_id = null, resolved_at = null, resolved_digest = null, updated_at = now()
    where organization_id = ${organizationId} and id = ${r.unmatched_money_id}
      and status = 'resolved' and resolved_receipt_id = ${r.id}
    returning amount::text as amount`)
  const row = done.rows[0]
  // The row moved on already (it can't: one receipt at a time, 0131). Nothing to undo.
  if (!row) return null
  await recordAudit(tx, {
    organizationId,
    action: 'finance.unmatched.reopened',
    actor,
    target: {
      type: UNMATCHED_TARGET,
      id: r.unmatched_money_id,
      label: moneyText(row.amount, 'NGN'),
    },
    before: { status: 'resolved' },
    after: { status: 'open', receipt: receiptRef(r.number ?? 0) },
    metadata: { entityId: r.entity_id, receiptId: r.id, subscriptionId: r.subscription_id },
  })
  return { kind: 'reopened', unmatchedId: r.unmatched_money_id }
}

async function queueBack(
  tx: DbOrTx,
  organizationId: string,
  r: ReceiptRow & { paystack_transaction_id: string; received_on: string },
  actor: Actor,
): Promise<Requeued> {
  const [made] = await tx
    .insert(unmatchedMoney)
    .values({
      organizationId,
      entityId: r.entity_id,
      paystackTransactionId: r.paystack_transaction_id,
      transactionOutcome: 'receipted',
      reversedReceiptId: r.id,
      amount: r.amount,
      currency: 'NGN',
      receivedOn: r.received_on,
      reason: 'receipt_reversed',
      contactId: r.contact_id,
      subscriptionId: r.subscription_id,
    })
    .returning({ id: unmatchedMoney.id })
  if (!made) throw new Error('requeue: unmatched money insert returned nothing')
  await recordAudit(tx, {
    organizationId,
    action: 'finance.unmatched.queued',
    actor,
    target: { type: UNMATCHED_TARGET, id: made.id, label: moneyText(r.amount, 'NGN') },
    after: { reason: UNMATCHED_REASON_LABELS.receipt_reversed, receivedOn: r.received_on },
    metadata: {
      entityId: r.entity_id,
      paystackTransactionId: r.paystack_transaction_id,
      reason: 'receipt_reversed',
      amount: r.amount,
      currency: 'NGN',
      contactId: r.contact_id,
      subscriptionId: r.subscription_id,
      receiptId: r.id,
    },
  })
  // Posts nothing (the reversal moved the money into suspense); written so it has its link.
  await post(
    tx,
    { organizationId, ...actor },
    { source: 'unmatched_money', id: made.id, event: 'received' },
  )
  return { kind: 'queued', unmatchedId: made.id }
}

/**
 * Right after the receipt's own FOR UPDATE in a reversal: its Paystack transaction FOR KEY SHARE
 * (what a new row's foreign key would take later, after the journal counter: the other way round
 * from storeSettlement, which deadlocked) and the row it was matched from FOR UPDATE (as resolve
 * holds it before posting). Nothing for a receipt that didn't come through Paystack.
 */
export async function holdForReversal(
  tx: DbOrTx,
  organizationId: string,
  receiptId: string,
): Promise<void> {
  await tx.execute(sql`select 1 from paystack_transactions t
    where t.organization_id = ${organizationId} and t.id = (select r.paystack_transaction_id
      from receipts r where r.organization_id = ${organizationId} and r.id = ${receiptId})
    for key share`)
  await tx.execute(sql`select 1 from unmatched_money u
    where u.organization_id = ${organizationId} and u.id = (select r.unmatched_money_id
      from receipts r where r.organization_id = ${organizationId} and r.id = ${receiptId})
    for update`)
}

/** After a receipt's reversal is written: its Paystack money back in the queue, else nothing. */
export async function requeueReversed(
  tx: DbOrTx,
  organizationId: string,
  receipt: { id: string; reason: ReversalReason },
  actor: Actor,
): Promise<Requeued> {
  if (!requeuesOnReversal(receipt.reason)) return null
  const receiptId = receipt.id
  const r = await receiptOf(tx, organizationId, receiptId)
  if (!r?.paystack_transaction_id || !r.received_on) return null
  if (r.unmatched_money_id) {
    return reopen(tx, organizationId, { ...r, unmatched_money_id: r.unmatched_money_id }, actor)
  }
  return queueBack(
    tx,
    organizationId,
    { ...r, paystack_transaction_id: r.paystack_transaction_id, received_on: r.received_on },
    actor,
  )
}
