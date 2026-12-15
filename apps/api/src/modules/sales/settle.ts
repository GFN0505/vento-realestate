import { Decimal, lagosTodayIso } from '@vento/shared'
import { and, eq, isNull, lt, lte, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { qualified } from '@/db/qualified'
import { reservations, salesDocuments, subscriptions, units } from '@/db/schema'
import { logger } from '@/lib/logger'
import { recordAudit } from '@/modules/audit/audit.service'
import {
  receivedOnSql,
  type SeamCtx,
  subscriptionMoney,
  voidSchedule,
} from '@/modules/payments/seam'
import { eraseDueApplications } from './applications/erase'
import { expireDueApplications } from './applications/expire'
import { LETTER_KINDS } from './letter-kinds'
import {
  RESERVATION_TARGET,
  SYSTEM_ACTOR,
  scheduleSubOf,
  subscriptionTarget,
} from './subscription-access'

// Holds and offers end on time (slice 3 plan §2): every write path that touches a unit settles it
// first under its lock (settleUnit), and the `sales sweep` job does the rest every 15 minutes, so
// a stale hold never blocks or allows a sale. Expiry and lapse are the System's.

type UnitRef = { id: string; projectId: string; number: string; entityId: string }

/** Ends the unit's hold when its time has passed (a discount hold waits for its request). */
async function expireHold(
  tx: DbOrTx,
  organizationId: string,
  unit: UnitRef,
  now: Date,
): Promise<number> {
  const ended = await tx
    .update(reservations)
    .set({
      status: 'expired',
      endedAt: now,
      version: sql`${reservations.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(
      and(
        eq(reservations.organizationId, organizationId),
        eq(reservations.unitId, unit.id),
        eq(reservations.status, 'active'),
        lte(reservations.heldUntil, now),
        isNull(reservations.approvalRequestId),
      ),
    )
    .returning({ id: reservations.id, contactId: reservations.contactId })
  for (const r of ended) {
    await recordAudit(tx, {
      organizationId,
      action: 'sales.reservation.expired',
      actor: SYSTEM_ACTOR,
      target: { type: RESERVATION_TARGET, id: r.id, label: `Unit ${unit.number}` },
      metadata: { projectId: unit.projectId, entityId: unit.entityId, unitId: unit.id },
    })
  }
  return ended.length
}

/**
 * Lapses the unit's offer when its date has passed with nothing received (spec: a part deposit
 * doesn't lapse). The offer is locked SKIP LOCKED: a receipt or KYC verify holding it (they lock
 * the subscription before the unit) is left to finish, and the next pass settles it.
 */
async function lapseOffer(
  tx: DbOrTx,
  organizationId: string,
  unit: UnitRef,
  today: string,
): Promise<boolean> {
  const [offer] = await tx
    .select()
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.organizationId, organizationId),
        eq(subscriptions.unitId, unit.id),
        eq(subscriptions.status, 'offered'),
        lt(subscriptions.offerValidUntil, today),
      ),
    )
    .for('update', { skipLocked: true })
  if (!offer) return false
  const money = (await subscriptionMoney(tx, organizationId, [offer], today)).get(offer.id)
  if (money && new Decimal(money.received).gt(0)) return false
  await lapse(tx, { organizationId, actor: SYSTEM_ACTOR }, offer)
  return true
}

/** The lapse itself: status, the schedule and the letter void, audit. The caller holds the row. */
export async function lapse(
  tx: DbOrTx,
  ctx: SeamCtx,
  offer: Pick<
    typeof subscriptions.$inferSelect,
    'id' | 'number' | 'entityId' | 'projectId' | 'unitId'
  >,
): Promise<void> {
  await tx
    .update(subscriptions)
    .set({
      status: 'lapsed',
      lapsedAt: sql`now()`,
      version: sql`${subscriptions.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(
      and(eq(subscriptions.organizationId, ctx.organizationId), eq(subscriptions.id, offer.id)),
    )
  await voidSchedule(tx, ctx, scheduleSubOf(offer), 'lapsed')
  const voided = await tx
    .update(salesDocuments)
    .set({ status: 'void', voidedAt: sql`now()`, voidReason: 'lapsed', updatedAt: sql`now()` })
    .where(
      and(
        eq(salesDocuments.organizationId, ctx.organizationId),
        eq(salesDocuments.subscriptionId, offer.id),
        eq(salesDocuments.status, 'issued'),
      ),
    )
    .returning({
      id: salesDocuments.id,
      kind: salesDocuments.kind,
      number: salesDocuments.number,
      version: salesDocuments.version,
    })
  const meta = { projectId: offer.projectId, entityId: offer.entityId, unitId: offer.unitId }
  for (const d of voided) {
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.document.voided',
      actor: ctx.actor,
      target: { type: 'sales_document', id: d.id, label: LETTER_KINDS[d.kind].ref(d.number) },
      metadata: {
        ...meta,
        subscriptionId: offer.id,
        kind: d.kind,
        version: d.version,
        reason: 'lapsed',
      },
    })
  }
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'sales.subscription.lapsed',
    actor: ctx.actor,
    target: subscriptionTarget(offer),
    metadata: meta,
  })
}

/**
 * A reserved unit nothing holds any more goes back to available. Never touches a sold, allocated
 * or not-released unit.
 */
export async function freeUnitIfUnheld(tx: DbOrTx, organizationId: string, unitId: string) {
  await tx.execute(sql`
    update units u set status = 'available', updated_at = now()
    where u.organization_id = ${organizationId} and u.id = ${unitId} and u.status = 'reserved'
      and not exists (select 1 from reservations r
        where r.organization_id = u.organization_id and r.unit_id = u.id and r.status = 'active')
      and not exists (select 1 from subscriptions s
        where s.organization_id = u.organization_id and s.unit_id = u.id
          and s.status in ('offered', 'active', 'completed'))`)
}

/**
 * Settles one unit: an ended hold expires, an ended offer with nothing received lapses, and the
 * unit is freed when nothing holds it. The caller holds the unit's lock (and its project's).
 */
export async function settleUnit(
  tx: DbOrTx,
  organizationId: string,
  unit: UnitRef,
  now: Date,
  today: string,
): Promise<{ expired: number; lapsed: number }> {
  const expired = await expireHold(tx, organizationId, unit, now)
  const lapsed = (await lapseOffer(tx, organizationId, unit, today)) ? 1 : 0
  await freeUnitIfUnheld(tx, organizationId, unit.id)
  return { expired, lapsed }
}

const BATCH = 200

type Due = { organization_id: string; unit_id: string }

/** Units with an ended hold or offer, after `after` (keyset), across organizations. */
async function dueUnits(db: DbOrTx, now: Date, today: string, after: Due | null): Promise<Due[]> {
  const from = after
    ? sql`and (x.organization_id, x.unit_id) > (${after.organization_id}::uuid, ${after.unit_id}::uuid)`
    : sql``
  const { rows } = await db.execute<Due>(sql`
    select distinct x.organization_id, x.unit_id from (
      select r.organization_id, r.unit_id from reservations r
      where r.status = 'active' and r.held_until <= ${now.toISOString()}::timestamptz
        and r.approval_request_id is null
      union all
      select s.organization_id, s.unit_id from subscriptions s
      where s.status = 'offered' and s.offer_valid_until < ${today}::date
        -- An ended offer that took money never lapses (code review): leave it out, or it would
        -- come back in every batch of every run.
        and ${receivedOnSql(sql`s`)} = 0
    ) x
    where true ${from}
    order by x.organization_id, x.unit_id
    limit ${BATCH}`)
  return rows
}

/**
 * The `sales sweep` job (every 15 minutes): settles every unit with an ended hold or offer, 200
 * units per transaction, each unit locked (SKIP LOCKED: a unit someone is working on is settled by
 * their own write). Idempotent; visits each unit once per run. Returns counts only.
 */
export async function sweepSales(
  db: DbOrTx,
  now: Date,
): Promise<{
  units: number
  expired: number
  lapsed: number
  applications: number
  applicationsErased: number
}> {
  const today = lagosTodayIso(now)
  const counts = { units: 0, expired: 0, lapsed: 0, applications: 0, applicationsErased: 0 }
  let after: Due | null = null
  for (;;) {
    const due = await dueUnits(db, now, today, after)
    if (due.length === 0) break
    after = due.at(-1) ?? null
    const done = await db.transaction(async (tx) => {
      const n = { settled: 0, expired: 0, lapsed: 0 }
      for (const d of due) {
        const [unit] = await tx
          .select({
            id: units.id,
            projectId: units.projectId,
            number: units.number,
            entityId: sql<string>`(select p.entity_id from projects p
              where p.organization_id = ${qualified(units.organizationId)} and p.id = ${qualified(units.projectId)})`,
          })
          .from(units)
          .where(and(eq(units.organizationId, d.organization_id), eq(units.id, d.unit_id)))
          .for('update', { of: units, skipLocked: true })
        if (!unit) continue
        const r = await settleUnit(tx, d.organization_id, unit, now, today)
        n.settled++
        n.expired += r.expired
        n.lapsed += r.lapsed
      }
      return n
    })
    counts.units += done.settled
    counts.expired += done.expired
    counts.lapsed += done.lapsed
    if (due.length < BATCH) break
  }
  // Slice 4: application links past their 14 days (they already read as expired).
  counts.applications = await expireDueApplications(db, now)
  // Then what has been kept 90 days: declined, never reviewed, ended links' prefill (owner).
  counts.applicationsErased = await eraseDueApplications(db, now)
  logger.info('Sales sweep', counts)
  return counts
}
