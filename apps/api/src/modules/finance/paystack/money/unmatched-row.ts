import {
  auditDateText,
  journalRef,
  lagosTodayIso,
  MATCH_NOT_NAIRA_MESSAGE,
  subscriptionRef,
  type UnmatchedStatus,
  unmatchedClearedMessage,
  unmatchedNotOpenMessage,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { conflict, notFound } from '@/lib/errors'
import { companyScopeSql } from './read-unmatched'

// One Unmatched money in row as matching, Leave for later and Close see it (Finance slice 13 plan
// §2 rules 6–8): in the member's companies (NOT_FOUND otherwise, project-limited members reach
// none), read unlocked for the scope check and again FOR UPDATE once the sale is locked (the lock
// order: company → project → buyer → sale → the row → books → chart). Its refusals name who
// matched or closed it and when. The lock is its own statement on unmatched_money alone, and the
// names are read in the next one: a statement that waited for the lock sees the winner's row,
// but not the receipt and names the winner wrote with it, so one read would say "Someone".

type Ctx = Pick<ServiceContext, 'organizationId' | 'member'>

export type QueueRow = {
  id: string
  entityId: string
  status: UnmatchedStatus
  currency: string
  amount: string
  receivedOn: string
  paystackTransactionId: string
  gatewayAccountId: string
  channel: string
  reference: string
  resolvedBy: string | null
  resolvedByUserId: string | null
  resolvedReceiptId: string | null
  resolvedDigest: string | null
  /** The resolved receipt's sale and status (an idempotent retry answers it while recorded). */
  resolvedSaleId: string | null
  resolvedReceiptStatus: string | null
  resolvedAt: Date | null
  resolvedSaleNo: number | null
  closedBy: string | null
  closedAt: Date | null
  clearedBy: string | null
  clearedAt: Date | null
  clearedJournalNo: number | null
}

type Raw = {
  id: string
  entity_id: string
  status: UnmatchedStatus
  currency: string
  amount: string
  received_on: string
  paystack_transaction_id: string
  gateway_account_id: string
  channel: string
  reference: string
  resolved_by: string | null
  resolved_by_user_id: string | null
  resolved_receipt_id: string | null
  resolved_digest: string | null
  resolved_sale_id: string | null
  resolved_receipt_status: string | null
  resolved_at: string | Date | null
  resolved_sale_no: number | null
  closed_by: string | null
  closed_at: string | Date | null
  cleared_by: string | null
  cleared_at: string | Date | null
  cleared_journal_no: number | null
}

const at = (v: string | Date | null) => (v === null ? null : new Date(v))

const toRow = (r: Raw): QueueRow => ({
  id: r.id,
  entityId: r.entity_id,
  status: r.status,
  currency: r.currency,
  amount: r.amount,
  receivedOn: r.received_on,
  paystackTransactionId: r.paystack_transaction_id,
  gatewayAccountId: r.gateway_account_id,
  channel: r.channel,
  reference: r.reference,
  resolvedBy: r.resolved_by,
  resolvedByUserId: r.resolved_by_user_id,
  resolvedReceiptId: r.resolved_receipt_id,
  resolvedDigest: r.resolved_digest,
  resolvedSaleId: r.resolved_sale_id,
  resolvedReceiptStatus: r.resolved_receipt_status,
  resolvedAt: at(r.resolved_at),
  resolvedSaleNo: r.resolved_sale_no,
  closedBy: r.closed_by,
  closedAt: at(r.closed_at),
  clearedBy: r.cleared_by,
  clearedAt: at(r.cleared_at),
  clearedJournalNo: r.cleared_journal_no,
})

async function read(tx: DbOrTx, ctx: Ctx, id: string, lock: boolean): Promise<QueueRow> {
  const scope = companyScopeSql(ctx)
  if (scope === null) throw notFound()
  if (lock) {
    const held = await tx.execute(sql`select u.id from unmatched_money u
      where u.organization_id = ${ctx.organizationId} and u.id = ${id} ${scope}
      for update`)
    if (held.rows.length === 0) throw notFound()
  }
  const result = await tx.execute<Raw>(sql`
    select u.id, u.entity_id, u.status::text as status, u.currency, u.amount::text as amount,
      u.received_on::text as received_on, u.paystack_transaction_id, t.gateway_account_id,
      t.channel, t.reference,
      ru.name as resolved_by, u.resolved_by_user_id, u.resolved_receipt_id, u.resolved_digest,
      r.subscription_id as resolved_sale_id, r.status::text as resolved_receipt_status,
      u.resolved_at, s.number as resolved_sale_no,
      cu.name as closed_by, u.closed_at, clu.name as cleared_by, u.cleared_at,
      (select je.number from journal_drafts d
        join journal_entries je on je.organization_id = d.organization_id and je.id = d.entry_id
        where d.organization_id = u.organization_id and d.id = u.cleared_draft_id)
        as cleared_journal_no
    from unmatched_money u
    join paystack_transactions t on t.organization_id = u.organization_id
      and t.id = u.paystack_transaction_id
    left join users ru on ru.id = u.resolved_by_user_id
    left join receipts r on r.organization_id = u.organization_id and r.id = u.resolved_receipt_id
    left join subscriptions s on s.organization_id = r.organization_id and s.id = r.subscription_id
    left join users cu on cu.id = u.closed_by_user_id
    left join users clu on clu.id = u.cleared_by_user_id
    where u.organization_id = ${ctx.organizationId} and u.id = ${id} ${scope}`)
  const r = result.rows[0]
  if (!r) throw notFound()
  return toRow(r)
}

/** The row in the member's companies, unlocked (NOT_FOUND outside them). */
export const queueRowInScope = (tx: DbOrTx, ctx: Ctx, id: string) => read(tx, ctx, id, false)

/** The row FOR UPDATE, after the sale's lock when matching. */
export const lockQueueRow = (tx: DbOrTx, ctx: Ctx, id: string) => read(tx, ctx, id, true)

const LAGOS_TIME = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

/** "14:02" today (Lagos), else "14:02 on 2 Jan 2027". */
export function whenText(instant: Date, now = new Date()): string {
  const time = LAGOS_TIME.format(instant)
  const day = lagosTodayIso(instant)
  return day === lagosTodayIso(now) ? time : `${time} on ${auditDateText(day)}`
}

/** CONFLICT `unmatched_not_open` unless the row is open: who matched or closed it, and when. */
export function assertQueueOpen(row: QueueRow): void {
  if (row.status === 'open') return
  if (row.status === 'resolved') {
    const sale = row.resolvedSaleNo === null ? null : subscriptionRef(row.resolvedSaleNo)
    throw conflict(
      'unmatched_not_open',
      unmatchedNotOpenMessage(
        row.resolvedBy ?? 'Someone',
        sale ?? 'a sale',
        whenText(row.resolvedAt ?? new Date()),
      ),
    )
  }
  if (row.status === 'cleared') {
    const journal = row.clearedJournalNo === null ? 'a journal' : journalRef(row.clearedJournalNo)
    throw conflict(
      'unmatched_not_open',
      unmatchedClearedMessage(
        row.clearedBy ?? 'Someone',
        journal,
        whenText(row.clearedAt ?? new Date()),
      ),
    )
  }
  throw conflict(
    'unmatched_not_open',
    unmatchedNotOpenMessage(row.closedBy ?? 'Someone', null, whenText(row.closedAt ?? new Date())),
  )
}

/** CONFLICT `currency_not_ngn`: foreign money is refunded in Paystack and closed, never matched. */
export function assertQueueNaira(row: QueueRow): void {
  if (row.currency !== 'NGN') throw conflict('currency_not_ngn', MATCH_NOT_NAIRA_MESSAGE)
}
