import { ORPCError } from '@orpc/server'
import { type AllocateOutput, type allocateInput, allocationRef } from '@vento/shared'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { parcels, projectParcels, subscriptions, unitAllocations, units } from '@/db/schema'
import type { Mailer } from '@/email/mailer'
import { nextNumber } from '@/lib/counters'
import { conflict } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { subscriptionMoney } from '@/modules/payments/seam'
import { loadProject } from '@/modules/projects/project-access'
import type { KycFact } from '../activation'
import { loadKyc } from '../kyc-read'
import { deliverLetter, type LetterDelivery } from '../letter-delivery'
import { issueLetter } from '../letters'
import { lockUnit } from '../sales-access'
import { salesRules } from '../sales-settings.service'
import {
  lockSubscription,
  type SubscriptionRecord,
  seamCtxOf,
  subscriptionTarget,
} from '../subscription-access'
import { type At, nowAt } from '../subscription-create'
import { getSubscription } from '../subscriptions-read'
import { allocationSnapshot } from './allocation-snapshot'
import { allocationConflict, allocationFactsOf, allocationVerdict } from './ready'

// Issue allocation letter (slice 6 plan §5, decision 0049): in one transaction, in lock order
// (project → parcels FOR SHARE → unit → buyer's KYC FOR SHARE → subscription → money), the AL
// letter v1, the `letter` allocation and the unit `allocated`. KYC is held before the
// subscription because KYC writes lock KYC then the buyer's subscriptions (verify activates
// them): the other order could deadlock with a verify. Emailed after commit; a failed render or email is
// reported, never thrown. Allocation never moves back on its own (question 5).

type Ctx = ServiceContext

export function staleConflict() {
  return conflict(
    'stale',
    'This subscription changed a moment ago. Check the latest, then try again.',
  )
}

/**
 * The project, its land, the unit and the buyer's KYC, then the subscription, each locked (lock
 * order, decision 0042). The parcels and the KYC are held FOR SHARE so an encumbrance or a KYC
 * flag (both FOR UPDATE) lands before or after, never between the check and the write. NOT_FOUND
 * outside scope. `kyc` is the locked buyer's KYC, for the verdict.
 */
export async function lockForAllocation(
  tx: DbOrTx,
  ctx: Ctx,
  subscriptionId: string,
): Promise<{ sub: SubscriptionRecord; kyc: KycFact | null }> {
  const [ref] = await tx
    .select({
      projectId: subscriptions.projectId,
      unitId: subscriptions.unitId,
      contactId: subscriptions.contactId,
    })
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.organizationId, ctx.organizationId),
        eq(subscriptions.id, subscriptionId),
      ),
    )
  // Out of scope is NOT_FOUND either way: loadProject and lockSubscription both check.
  if (ref) {
    await loadProject(tx, ctx, ref.projectId, { lock: true })
    const links = tx
      .select({ id: projectParcels.parcelId })
      .from(projectParcels)
      .where(
        and(
          eq(projectParcels.organizationId, ctx.organizationId),
          eq(projectParcels.projectId, ref.projectId),
        ),
      )
    await tx
      .select({ id: parcels.id })
      .from(parcels)
      .where(and(eq(parcels.organizationId, ctx.organizationId), inArray(parcels.id, links)))
      // A fixed order, as assertParcelsNotBlocked, so overlapping lockers can't deadlock.
      .orderBy(asc(parcels.id))
      .for('share')
    await lockUnit(tx, ctx, ref.projectId, ref.unitId)
  }
  // No KYC record reads as not verified (the verdict refuses), never as a missing sale.
  const k = ref
    ? await loadKyc(tx, ctx, ref.contactId, { share: true }).catch((e: unknown) => {
        if (e instanceof ORPCError && e.code === 'NOT_FOUND') return null
        throw e
      })
    : null
  const sub = await lockSubscription(tx, ctx, subscriptionId)
  // A sale's buyer never changes, so the KYC held is the locked sale's buyer's.
  if (ref && sub.contactId !== ref.contactId) throw new Error('lockForAllocation: buyer changed')
  const kyc = k
    ? { status: k.status, idExpiresOn: k.idExpiresOn, sourceOfFunds: k.sourceOfFunds }
    : null
  return { sub, kyc }
}

/** The emailed result as the output reads it (a held letter can't happen: terms are checked). */
export function emailedOf(d: LetterDelivery): AllocateOutput['letter']['emailed'] {
  return d.emailed === 'held' ? 'skipped' : d.emailed
}

export async function allocate(
  ctx: Ctx,
  input: z.output<typeof allocateInput>,
  deps: { mailer: Mailer },
  at: At = nowAt(),
): Promise<AllocateOutput> {
  const issued = await ctx.db.transaction(async (tx) => {
    const { sub, kyc } = await lockForAllocation(tx, ctx, input.id)
    if (sub.version !== input.expectedVersion) throw staleConflict()
    const money = (await subscriptionMoney(tx, ctx.organizationId, [sub], at.today)).get(sub.id)
    if (!money) throw new Error('allocate: no money read for the locked subscription')
    const { allocationThresholdPercent: threshold } = await salesRules(tx, ctx.organizationId)
    const facts = await allocationFactsOf(tx, ctx, sub, money, threshold, at.today, { kyc })
    const refusal = allocationVerdict(facts)
    if (refusal) throw allocationConflict(refusal)

    const number = await nextNumber(tx, ctx.organizationId, 'allocation_letter')
    const seam = seamCtxOf(ctx)
    const snapshot = await allocationSnapshot(
      tx,
      ctx.organizationId,
      sub,
      { number, version: 1, issuedOn: at.today, issuedByName: ctx.user.name },
      money,
    )
    const letter = await issueLetter(
      tx,
      { ...seam, userId: ctx.user.id },
      sub,
      'allocation_letter',
      snapshot,
      { number, version: 1 },
    )
    await tx.insert(unitAllocations).values({
      organizationId: ctx.organizationId,
      entityId: sub.entityId,
      projectId: sub.projectId,
      unitId: sub.unitId,
      subscriptionId: sub.id,
      source: 'letter',
      allocatedOn: at.today,
      letterDocumentId: letter.id,
      percentPaid: money.clearedPercentPaid,
      thresholdPercent: threshold,
      allocatedByUserId: ctx.user.id,
    })
    const moved = await tx
      .update(units)
      .set({ status: 'allocated', updatedAt: sql`now()` })
      .where(
        and(
          eq(units.organizationId, ctx.organizationId),
          eq(units.id, sub.unitId),
          eq(units.status, 'subscribed'),
        ),
      )
      .returning({ id: units.id })
    // The verdict read the locked unit as subscribed: anything else is a bug, not a race.
    if (moved.length !== 1) throw new Error('allocate: the locked unit was not subscribed')
    await tx
      .update(subscriptions)
      .set({ version: sql`${subscriptions.version} + 1`, updatedAt: sql`now()` })
      .where(
        and(eq(subscriptions.organizationId, ctx.organizationId), eq(subscriptions.id, sub.id)),
      )
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.allocation.issued',
      actor: actorOf(ctx),
      target: subscriptionTarget(sub),
      metadata: {
        projectId: sub.projectId,
        entityId: sub.entityId,
        unitId: sub.unitId,
        number: allocationRef(number),
        percentPaid: money.clearedPercentPaid,
        thresholdPercent: threshold,
      },
    })
    return { id: letter.id, number }
  })
  const delivery = await deliverLetter(ctx, deps.mailer, 'allocation_letter', {
    letterId: issued.id,
    emailLetter: input.emailLetter,
  })
  return {
    subscription: await getSubscription(ctx, input.id, at.today),
    letter: { id: issued.id, number: delivery.number, version: 1, emailed: emailedOf(delivery) },
  }
}
