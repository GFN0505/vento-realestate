import {
  buildSchedule,
  dueDateText,
  type ScheduleInputParsed,
  type ScheduleResult,
  type ScheduleVoidReason,
} from '@vento/shared'
import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import { eachChunk } from '@/db/bulk'
import type { DbOrTx } from '@/db/client'
import { scheduleRows, subscriptionCharges } from '@/db/schema'
import { badRequest, conflict } from '@/lib/errors'
import { type AuditActor, recordAudit } from '@/modules/audit/audit.service'

// The schedule side of the seam (decision 0042, payments plan §4): Sales calls these inside its
// own transaction with the subscription row already locked, and passes `today`. They never lock
// the subscription again. Each writes its own audit event.

/** Who acts, for the audit trail: the person, or the System for the sweep. */
export type SeamCtx = { organizationId: string; actor: AuditActor }

/** What the schedule needs of the (locked) subscription. */
export type ScheduleSubscription = {
  id: string
  entityId: string
  projectId: string
  number: string
}

const PLAN_CHANGED =
  'The plan changed while you were choosing. Check the schedule and create again.'

/**
 * The schedule for a sale, rebuilt here from the server's own input (never the browser's rows):
 * BAD_REQUEST `schedule_invalid` with the schedule's words, CONFLICT `plan_changed` when the
 * rows differ from what the person saw.
 */
export function planSchedule(input: ScheduleInputParsed, digest: string): ScheduleResult {
  const built = checkedSchedule(input)
  if (built.digest !== digest) throw conflict('plan_changed', PLAN_CHANGED)
  return built
}

/** The schedule, or BAD_REQUEST `schedule_invalid` with its words (no digest to compare). */
export function checkedSchedule(input: ScheduleInputParsed): ScheduleResult {
  const built = buildSchedule(input)
  const first = built.errors[0]
  if (first) throw badRequest('schedule_invalid', first.message)
  return built
}

/**
 * Version-1 rows of a new subscription. `chargeIds[i]` is the subscription charge that the
 * schedule's input charge `i` became. The deferred `schedule_rows_balance` checks the total at
 * commit.
 */
export async function createSchedule(
  tx: DbOrTx,
  ctx: SeamCtx,
  sub: ScheduleSubscription,
  plan: { input: ScheduleInputParsed; digest: string; chargeIds: readonly string[] },
): Promise<ScheduleResult> {
  const built = planSchedule(plan.input, plan.digest)
  const rows = built.rows.map((r) => {
    const chargeId = r.chargeIndex === null ? null : plan.chargeIds[r.chargeIndex]
    if (r.chargeIndex !== null && !chargeId) {
      throw new Error('createSchedule: a charge row has no subscription charge')
    }
    return {
      organizationId: ctx.organizationId,
      entityId: sub.entityId,
      subscriptionId: sub.id,
      version: 1,
      position: r.position,
      kind: r.kind,
      instalmentNumber: r.instalmentNumber,
      subscriptionChargeId: chargeId ?? null,
      label: r.label,
      dueOn: r.dueOn,
      amount: r.amount,
      currency: r.currency,
    }
  })
  await eachChunk(rows, (batch) => tx.insert(scheduleRows).values(batch))
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'sales.schedule.created',
    actor: ctx.actor,
    target: { type: 'subscription', id: sub.id, label: sub.number },
    after: { rows: built.rows.length, total: built.totals?.total ?? null },
    metadata: { projectId: sub.projectId, entityId: sub.entityId, version: 1 },
  })
  return built
}

/**
 * Extend offer (payments question 13): the version-1 deposit and the charges due with it move to
 * `until`. Refused on or after the first instalment (CONFLICT `extend_past_first_instalment`).
 */
export async function moveDepositDate(
  tx: DbOrTx,
  ctx: SeamCtx,
  sub: ScheduleSubscription,
  until: string,
): Promise<{ from: string; to: string }> {
  const rows = await tx
    .select({
      id: scheduleRows.id,
      kind: scheduleRows.kind,
      dueOn: scheduleRows.dueOn,
      chargeDue: subscriptionCharges.due,
    })
    .from(scheduleRows)
    .leftJoin(
      subscriptionCharges,
      and(
        eq(subscriptionCharges.organizationId, scheduleRows.organizationId),
        eq(subscriptionCharges.id, scheduleRows.subscriptionChargeId),
      ),
    )
    .where(
      and(
        eq(scheduleRows.organizationId, ctx.organizationId),
        eq(scheduleRows.subscriptionId, sub.id),
        eq(scheduleRows.version, 1),
        isNull(scheduleRows.voidedAt),
      ),
    )
    .orderBy(scheduleRows.position)
    .for('update', { of: scheduleRows })
  const deposit = rows.find((r) => r.kind === 'deposit')
  if (!deposit) throw new Error('moveDepositDate: the subscription has no live deposit row')
  const firstInstalment = rows.find((r) => r.kind === 'instalment')
  if (firstInstalment && until >= firstInstalment.dueOn) {
    throw conflict(
      'extend_past_first_instalment',
      `The first instalment is due on ${dueDateText(firstInstalment.dueOn)}. Extend the offer to an earlier date.`,
    )
  }
  // With no instalments (an outright plan) every live row falls with the deposit, charges due
  // "with the last instalment" included, so all move (the 0057 guard allows the same).
  const moving = rows
    .filter(
      (r) =>
        !firstInstalment ||
        r.kind === 'deposit' ||
        (r.kind === 'charge' && r.chargeDue === 'with_deposit'),
    )
    .map((r) => r.id)
  await tx
    .update(scheduleRows)
    .set({ dueOn: until, updatedAt: sql`now()` })
    .where(
      and(eq(scheduleRows.organizationId, ctx.organizationId), inArray(scheduleRows.id, moving)),
    )
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'sales.schedule.deposit_moved',
    actor: ctx.actor,
    target: { type: 'subscription', id: sub.id, label: sub.number },
    before: { depositDueOn: deposit.dueOn },
    after: { depositDueOn: until },
    metadata: { projectId: sub.projectId, entityId: sub.entityId },
  })
  return { from: deposit.dueOn, to: until }
}

/** Voids every live row (a lapse now; an ended sale in slice 7). */
export async function voidSchedule(
  tx: DbOrTx,
  ctx: SeamCtx,
  sub: ScheduleSubscription,
  reason: ScheduleVoidReason,
): Promise<number> {
  const voided = await tx
    .update(scheduleRows)
    .set({ voidedAt: sql`now()`, voidReason: reason, updatedAt: sql`now()` })
    .where(
      and(
        eq(scheduleRows.organizationId, ctx.organizationId),
        eq(scheduleRows.subscriptionId, sub.id),
        isNull(scheduleRows.voidedAt),
      ),
    )
    .returning({ id: scheduleRows.id })
  if (voided.length === 0) return 0
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'sales.schedule.voided',
    actor: ctx.actor,
    target: { type: 'subscription', id: sub.id, label: sub.number },
    after: { rows: voided.length },
    metadata: { projectId: sub.projectId, entityId: sub.entityId, reason },
  })
  return voided.length
}

/**
 * A sale ended (cancelled or defaulted, Sales slice 7): every live row is voided, paid ones too,
 * with what was paid kept on them (decision 0051). The sale already reads ended, so the balance
 * guard allows no live rows at commit.
 */
export function onSubscriptionEnded(
  tx: DbOrTx,
  ctx: SeamCtx,
  sub: ScheduleSubscription,
): Promise<number> {
  return voidSchedule(tx, ctx, sub, 'ended')
}
