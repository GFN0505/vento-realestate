import { type Currency, moneyText, type ReceiptMethod, subscriptionRef } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { conflict, notFound } from '@/lib/errors'
import { type AuditActor, recordAudit } from '@/modules/audit/audit.service'

// A receipt closes a transfer notice (three ways to get paid, plan §3 rule 7; decision 0097), in
// the receipt's own transaction, after the sale's money lock. Two ways:
// - **From the notice** (Record receipt opened from it, `transferNoticeId`): that notice, on this
//   sale, waiting or marked not in the bank (money found later). It is locked and checked right
//   after the sale (`lockNoticeForReceipt`), before the receipt is written, so a notice another
//   receipt answered refuses this one with nothing written. The amount may differ from what the
//   buyer typed (they may have mistyped); the audit keeps both.
// - **Any other receipt by transfer** (`bank_transfer`, `foreign_transfer`: Record receipt, a
//   statement line's Confirm or Match): the oldest waiting notice on the sale with the same
//   amount, so the same money is never recorded twice from a notice still waiting. Cash, POS,
//   cheques and Paystack's money (card, virtual account, the queue's Match) close none: the buyer
//   said they sent a transfer to the bank. `skip locked`: a notice Finance is marking "Not in the
//   bank", or recording from, at this moment is theirs, and this receipt takes none rather than
//   wait.

export const NOTICE_TARGET = 'transfer_notice'

/** Methods whose receipt may be the transfer a buyer told us about. */
const TRANSFERS: ReadonlySet<ReceiptMethod> = new Set(['bank_transfer', 'foreign_transfer'])

type Sale = { organizationId: string; subscriptionId: string; saleNumber: number }

/** Locks the notice Record receipt came from and checks it can take a receipt. */
export async function lockNoticeForReceipt(tx: DbOrTx, s: Sale, noticeId: string): Promise<void> {
  const r = await tx.execute<{ status: string; subscription_id: string }>(sql`
    select status::text as status, subscription_id from transfer_notices
    where organization_id = ${s.organizationId} and id = ${noticeId}
    for update`)
  const n = r.rows[0]
  if (!n || n.subscription_id !== s.subscriptionId) throw notFound()
  if (n.status === 'received') {
    throw conflict(
      'notice_closed',
      `Another receipt already answered this transfer notice on ${subscriptionRef(s.saleNumber)}. Record the receipt without it.`,
    )
  }
}

export type ReceiptNotice = Sale & {
  amount: string
  currency: Currency
  method: ReceiptMethod
  receiptId: string
  actor: AuditActor & { userId: string }
  /** The notice Record receipt was opened from (already locked), if any. */
  noticeId?: string | null
}

type Closed = {
  id: string
  entity_id: string
  amount: string
  currency: Currency
  sent_on: string
  was: string
}

/** Closes the notice this receipt answers, if any; returns its id. */
export async function closeNoticeForReceipt(tx: DbOrTx, r: ReceiptNotice): Promise<string | null> {
  if (!r.noticeId && !TRANSFERS.has(r.method)) return null
  const set = sql`set status = 'received', receipt_id = ${r.receiptId},
    closed_by_user_id = ${r.actor.userId}, closed_at = now(), updated_at = now()`
  const which = r.noticeId
    ? sql`n.organization_id = ${r.organizationId} and n.id = ${r.noticeId}
        and n.subscription_id = ${r.subscriptionId} and n.status in ('waiting', 'not_seen')`
    : sql`n.id = (select id from transfer_notices
        where organization_id = ${r.organizationId} and subscription_id = ${r.subscriptionId}
          and status = 'waiting' and amount = ${r.amount}::numeric
        order by created_at, id limit 1 for update skip locked)`
  // `o` reads the row as it was, so the audit names the status it really left.
  const closed = await tx.execute<Closed>(sql`update transfer_notices n ${set}
    from (select id, status::text as was from transfer_notices
      where organization_id = ${r.organizationId} and subscription_id = ${r.subscriptionId}) o
    where o.id = n.id and ${which}
    returning n.id, n.entity_id, n.amount::text as amount, n.currency, n.sent_on::text as sent_on,
      o.was`)
  const row = closed.rows[0]
  if (!row) {
    // lockNoticeForReceipt held it: only a bug gets here.
    if (r.noticeId) throw new Error('transfer notice changed under its lock')
    return null
  }
  await recordAudit(tx, {
    organizationId: r.organizationId,
    action: 'finance.transfer_notice.received',
    actor: r.actor,
    target: { type: NOTICE_TARGET, id: row.id, label: moneyText(row.amount, row.currency) },
    before: { status: row.was },
    after: { status: 'received' },
    metadata: {
      entityId: row.entity_id,
      subscriptionId: r.subscriptionId,
      receiptId: r.receiptId,
      noticeAmount: row.amount,
      receiptAmount: r.amount,
      currency: row.currency,
      sentOn: row.sent_on,
      fromNotice: Boolean(r.noticeId),
    },
  })
  return row.id
}
