import { createHash } from 'node:crypto'
import {
  Decimal,
  type InstalmentStatus,
  type RescheduleLine,
  type ScheduleChargeDue,
  type ScheduleRowKind,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { notMovedSql } from '../allocations-sql'
import { instalmentStatusSql, paidOnRowSql } from '../money-read'

// What a reschedule needs to know about one sale (Sales slice 8 plan §5, decisions 0053 and
// 0054), read under the caller's subscription lock: the live rows with what's counted as paid,
// what the approval will void and move, the counted receipts (so a payment landing in between
// expires the request), and how often it was rescheduled before. Four small queries.

/** A live row as `buildReschedule` takes it, with its status for the request's "Now" column. */
export type RescheduleFactLine = RescheduleLine & { status: InstalmentStatus }

/** One counted allocation of a part-paid row, to move to its part row on approval. */
export type RescheduleMove = {
  allocationId: string
  receiptId: string
  amount: string
  /** The part-paid row it sits on (voided; the part row is split from it). */
  sourceRowId: string
}

export type RescheduleFacts = {
  /** Every live row of the newest version, by position. */
  lines: RescheduleFactLine[]
  /** Unpaid and part-paid rows: voided `rescheduled` on approval. */
  voidIds: string[]
  /** Counted allocations on part-paid rows, oldest receipt first. */
  moves: RescheduleMove[]
  /** Σ counted receipts (held cash included), as the flow guard checks. */
  received: string
  /** A hash of the counted receipts' ids and statuses: any receipt or reversal changes it. */
  receiptSet: string
  revisions: { count: number; lastOn: string | null }
}

type LineRow = {
  id: string
  position: number
  kind: ScheduleRowKind
  instalment_number: number | null
  charge_id: string | null
  charge_due: ScheduleChargeDue | null
  label: string
  due_on: string
  amount: string
  paid: string
  status: InstalmentStatus
}

/** The sale's live rows with counted paid, its charge's due and the row's status today. */
async function liveLines(
  tx: DbOrTx,
  organizationId: string,
  subscriptionId: string,
  today: string,
): Promise<RescheduleFactLine[]> {
  const status = instalmentStatusSql(
    { dueOn: sql`l.due_on`, amount: sql`l.amount`, voided: sql`false`, paid: sql`l.paid` },
    today,
  )
  const { rows } = await tx.execute<LineRow>(sql`
    with l as (
      select r.id, r.position, r.kind::text as kind, r.instalment_number,
        r.subscription_charge_id as charge_id, c.due::text as charge_due, r.label, r.due_on,
        r.amount, ${paidOnRowSql(sql`r`)} as paid
      from schedule_rows r
      left join subscription_charges c
        on c.organization_id = r.organization_id and c.id = r.subscription_charge_id
      where r.organization_id = ${organizationId} and r.subscription_id = ${subscriptionId}
        and r.voided_at is null
        and r.version = (select max(v.version) from schedule_rows v
          where v.organization_id = ${organizationId} and v.subscription_id = ${subscriptionId}))
    select l.id, l.position, l.kind, l.instalment_number, l.charge_id, l.charge_due, l.label,
      l.due_on::text as due_on, l.amount::text as amount, l.paid::text as paid, ${status} as status
    from l order by l.position`)
  return rows.map((r) => ({
    id: r.id,
    position: r.position,
    kind: r.kind,
    instalmentNumber: r.instalment_number,
    chargeId: r.charge_id,
    chargeDue: r.charge_due,
    label: r.label,
    dueOn: r.due_on,
    amount: r.amount,
    paid: r.paid,
    status: r.status,
  }))
}

/** Counted allocations not moved away, on these rows (the part-paid ones). */
async function movesOn(
  tx: DbOrTx,
  organizationId: string,
  rowIds: readonly string[],
): Promise<RescheduleMove[]> {
  if (rowIds.length === 0) return []
  const ids = sql.join(
    rowIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  )
  const { rows } = await tx.execute<RescheduleMove>(sql`
    select a.id as "allocationId", a.receipt_id as "receiptId", a.amount::text as amount,
      a.schedule_row_id as "sourceRowId"
    from receipt_allocations a
    join receipts rc on rc.organization_id = a.organization_id and rc.id = a.receipt_id
    where a.organization_id = ${organizationId} and a.schedule_row_id in (${ids})
      and rc.status <> 'reversed' and ${notMovedSql(sql`a`)}
    order by rc.received_on, rc.created_at, a.receipt_id, a.schedule_row_id`)
  return rows
}

/** Counted receipts: their sum and a hash of their ids and statuses (sorted by id). */
async function countedReceipts(
  tx: DbOrTx,
  organizationId: string,
  subscriptionId: string,
): Promise<{ received: string; receiptSet: string }> {
  const { rows } = await tx.execute<{ id: string; status: string; amount: string }>(sql`
    select rc.id, rc.status::text as status, rc.amount::text as amount from receipts rc
    where rc.organization_id = ${organizationId} and rc.subscription_id = ${subscriptionId}
      and rc.status <> 'reversed'
    order by rc.id`)
  const received = rows.reduce((s, r) => s.plus(r.amount), new Decimal(0))
  const receiptSet = createHash('sha256')
    .update(JSON.stringify(rows.map((r) => [r.id, r.status])))
    .digest('hex')
  return { received: received.toFixed(2), receiptSet }
}

/** How many times the sale was rescheduled, and the Lagos day of the latest (the statement's line). */
export async function revisionsOf(
  tx: DbOrTx,
  organizationId: string,
  subscriptionId: string,
): Promise<RescheduleFacts['revisions']> {
  const { rows } = await tx.execute<{ count: number; last_on: string | null }>(sql`
    select count(*)::int as count,
      (max(r.created_at) at time zone 'Africa/Lagos')::date::text as last_on
    from schedule_reschedules r
    where r.organization_id = ${organizationId} and r.subscription_id = ${subscriptionId}`)
  return { count: rows[0]?.count ?? 0, lastOn: rows[0]?.last_on ?? null }
}

/**
 * A sale's reschedule facts. The caller holds the subscription lock (Sales' request and the
 * approval's execute), so the rows, receipts and revisions can't move while this reads.
 */
export async function rescheduleFacts(
  tx: DbOrTx,
  ctx: { organizationId: string },
  sub: { id: string },
  today: string,
): Promise<RescheduleFacts> {
  const lines = await liveLines(tx, ctx.organizationId, sub.id, today)
  const open = lines.filter((l) => new Decimal(l.amount).gt(l.paid))
  const partIds = open.filter((l) => new Decimal(l.paid).gt(0)).map((l) => l.id)
  const [moves, counted, revisions] = await Promise.all([
    movesOn(tx, ctx.organizationId, partIds),
    countedReceipts(tx, ctx.organizationId, sub.id),
    revisionsOf(tx, ctx.organizationId, sub.id),
  ])
  return { lines, voidIds: open.map((l) => l.id), moves, ...counted, revisions }
}
