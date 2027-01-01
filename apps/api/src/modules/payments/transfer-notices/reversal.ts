import {
  type Currency,
  moneyText,
  REQUEUE_REVERSAL_REASONS,
  type ReversalReason,
  receiptRef,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { recordAudit } from '@/modules/audit/audit.service'
import { NOTICE_TARGET } from './receipt-notice'

// A reversed receipt's transfer notice (decision 0097, as 0093 does for Paystack's queue): in the
// reversal's approving transaction the notice the receipt answered is held right after its
// statement line (the lock order: sale → receipt → Paystack row → line → notice), then waits
// again for the reasons that say the money is still to be placed (the wrong sale, the wrong
// amount, other). Recalled by the bank, AML review and recorded twice leave it received: the
// money is explained. A waiting twin (the buyer told us the same amount and day again since) is
// the one Finance checks, so this one stays received, with a note in the audit. No notice lock:
// the reversal holds the sale, and a press only ever inserts.

const REOPENS: ReadonlySet<ReversalReason> = new Set(REQUEUE_REVERSAL_REASONS)

type Actor = { userId: string; name: string }

export async function holdNoticeForReversal(
  tx: DbOrTx,
  organizationId: string,
  receiptId: string,
): Promise<void> {
  await tx.execute(sql`select 1 from transfer_notices
    where organization_id = ${organizationId} and receipt_id = ${receiptId} for update`)
}

/** After the receipt is marked reversed: its notice back to waiting, else nothing. */
export async function reopenReversedNotice(
  tx: DbOrTx,
  organizationId: string,
  receipt: { id: string; number: number | null; reason: ReversalReason },
  actor: Actor,
): Promise<boolean> {
  if (!REOPENS.has(receipt.reason)) return false
  const r = await tx.execute<{
    id: string
    entity_id: string
    subscription_id: string
    amount: string
    currency: Currency
    twin: boolean
  }>(sql`
    select n.id, n.entity_id, n.subscription_id, n.amount::text as amount, n.currency,
      exists (select 1 from transfer_notices t where t.organization_id = n.organization_id
        and t.subscription_id = n.subscription_id and t.status = 'waiting'
        and t.amount = n.amount and t.sent_on = n.sent_on) as twin
    from transfer_notices n
    where n.organization_id = ${organizationId} and n.receipt_id = ${receipt.id}`)
  const n = r.rows[0]
  if (!n) return false
  if (!n.twin) {
    await tx.execute(sql`update transfer_notices set status = 'waiting', receipt_id = null,
      closed_by_user_id = null, closed_at = null, updated_at = now()
      where organization_id = ${organizationId} and id = ${n.id}`)
  }
  await recordAudit(tx, {
    organizationId,
    action: 'finance.transfer_notice.reopened',
    actor,
    target: { type: NOTICE_TARGET, id: n.id, label: moneyText(n.amount, n.currency) },
    before: { status: 'received' },
    after: { status: n.twin ? 'received' : 'waiting' },
    metadata: {
      entityId: n.entity_id,
      subscriptionId: n.subscription_id,
      receiptId: receipt.id,
      receipt: receiptRef(receipt.number ?? 0),
      reason: receipt.reason,
      ...(n.twin && { kept: 'The buyer has told us about the same transfer again since' }),
    },
  })
  return !n.twin
}
