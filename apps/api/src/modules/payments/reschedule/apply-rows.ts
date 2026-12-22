import type { RescheduleRow } from '@vento/shared'
import { and, eq, inArray, isNull, max, sql } from 'drizzle-orm'
import { eachChunk } from '@/db/bulk'
import type { DbOrTx } from '@/db/client'
import { receiptAllocations, scheduleRows } from '@/db/schema'
import { recordAudit } from '@/modules/audit/audit.service'
import type { ScheduleSubscription, SeamCtx } from '../schedules'
import type { RescheduleMove } from './facts'

// The rows side of an approved reschedule (Sales slice 8 plan §5, decisions 0053 and 0054), run
// inside the approval's transaction after Sales has locked the sale, re-checked the request and
// written the `schedule_reschedules` row. Rows stay in their stored version: the replaced rows are
// voided `rescheduled` and the new ones inserted beside the paid ones, positions continuing from
// the highest; each part row gets its source's counted allocations, moved (insert-only). 0087's
// guards check every step, and at commit that the rows and moves add up. Doesn't call
// onMoneyChanged: Sales does (nothing moves, but the seam rule holds).

export type RescheduleApply = {
  rescheduleId: string
  /** The new rows exactly as approved, in `buildReschedule`'s order. */
  rows: readonly RescheduleRow[]
  /** The unpaid and part-paid live rows the new ones replace. */
  voidIds: readonly string[]
  /** Counted allocations of the part-paid rows, each to its part row. */
  moves: readonly RescheduleMove[]
}

export type RescheduleApplied = { voided: number; added: number; moved: number }

/** Locks the sale's live rows (position order) and gives their ids, the version and top position. */
async function lockRows(tx: DbOrTx, ctx: SeamCtx, subscriptionId: string) {
  const sale = and(
    eq(scheduleRows.organizationId, ctx.organizationId),
    eq(scheduleRows.subscriptionId, subscriptionId),
  )
  // NO KEY UPDATE, not UPDATE: the reminder job's KEY SHARE (its row foreign key) isn't blocked
  // (plan §2 *Lock order*).
  const live = await tx
    .select({ id: scheduleRows.id })
    .from(scheduleRows)
    .where(and(sale, isNull(scheduleRows.voidedAt)))
    .orderBy(scheduleRows.position)
    .for('no key update')
  const [top] = await tx
    .select({ version: max(scheduleRows.version), position: max(scheduleRows.position) })
    .from(scheduleRows)
    .where(sale)
  if (!top?.version || !top.position) throw new Error('applyRescheduleRows: the sale has no rows')
  return { live: new Set(live.map((r) => r.id)), version: top.version, position: top.position }
}

/** Each move comes off a row being replaced (its part row is checked as it lands). */
function assertMovesFromReplaced(moves: readonly RescheduleMove[], voidIds: ReadonlySet<string>) {
  for (const m of moves) {
    if (!voidIds.has(m.sourceRowId)) {
      throw new Error('applyRescheduleRows: a move names a row that is not being replaced')
    }
  }
}

export async function applyRescheduleRows(
  tx: DbOrTx,
  ctx: SeamCtx,
  sub: ScheduleSubscription,
  apply: RescheduleApply,
): Promise<RescheduleApplied> {
  const { live, version, position } = await lockRows(tx, ctx, sub.id)
  const voidIds = new Set(apply.voidIds)
  if (voidIds.size !== apply.voidIds.length) {
    throw new Error('applyRescheduleRows: a row to replace is named twice')
  }
  // Under the lock nothing else voids a row, so this only fires on a caller's mistake.
  if ([...voidIds].some((id) => !live.has(id))) {
    throw new Error('applyRescheduleRows: a row to replace is not live')
  }
  assertMovesFromReplaced(apply.moves, voidIds)
  const voided = voidIds.size
    ? await tx
        .update(scheduleRows)
        // now(), the transaction's start: 0087 matches the part row's source on it.
        .set({ voidedAt: sql`now()`, voidReason: 'rescheduled', updatedAt: sql`now()` })
        .where(
          and(
            eq(scheduleRows.organizationId, ctx.organizationId),
            eq(scheduleRows.subscriptionId, sub.id),
            inArray(scheduleRows.id, [...voidIds]),
            isNull(scheduleRows.voidedAt),
          ),
        )
        .returning({ id: scheduleRows.id })
    : []
  // Every row asked for, voided once: the lock and the check above make a shortfall a bug, and a
  // reschedule that left a replaced row live would double count it (review m-6).
  if (voided.length !== voidIds.size) {
    throw new Error('applyRescheduleRows: not every row to replace was voided')
  }
  const values = apply.rows.map((r, i) => ({
    organizationId: ctx.organizationId,
    entityId: sub.entityId,
    subscriptionId: sub.id,
    version,
    position: position + i + 1,
    kind: r.kind,
    instalmentNumber: r.instalmentNumber,
    subscriptionChargeId: r.chargeId,
    label: r.label,
    dueOn: r.dueOn,
    amount: r.amount,
    currency: r.currency,
    rescheduleId: apply.rescheduleId,
    splitFromRowId: r.splitFromRowId,
  }))
  const partOf = new Map<string, { id: string; currency: string }>()
  await eachChunk(values, async (batch) => {
    const out = await tx.insert(scheduleRows).values(batch).returning({
      id: scheduleRows.id,
      splitFromRowId: scheduleRows.splitFromRowId,
      currency: scheduleRows.currency,
    })
    for (const r of out) if (r.splitFromRowId) partOf.set(r.splitFromRowId, r)
  })
  const allocations = apply.moves.map((m) => {
    const part = partOf.get(m.sourceRowId)
    if (!part) throw new Error('applyRescheduleRows: a part-paid row has no part row')
    return {
      organizationId: ctx.organizationId,
      receiptId: m.receiptId,
      subscriptionId: sub.id,
      scheduleRowId: part.id,
      amount: m.amount,
      currency: part.currency,
      movedFromAllocationId: m.allocationId,
    }
  })
  await eachChunk(allocations, (batch) => tx.insert(receiptAllocations).values(batch))
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'sales.schedule.voided',
    actor: ctx.actor,
    target: { type: 'subscription', id: sub.id, label: sub.number },
    after: { rows: voided.length },
    metadata: {
      projectId: sub.projectId,
      entityId: sub.entityId,
      reason: 'rescheduled',
      rescheduleId: apply.rescheduleId,
      rowsAdded: values.length,
      partRows: partOf.size,
      allocationsMoved: allocations.length,
    },
  })
  return { voided: voided.length, added: values.length, moved: allocations.length }
}
