import {
  addDays,
  Decimal,
  displayAmountNgn,
  dueDateText,
  type extendOfferInput,
  type ScheduleRow,
  type SubscriptionDetail,
  toMoneyString,
} from '@vento/shared'
import { and, asc, eq, isNull, max, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { salesDocuments, scheduleRows, subscriptions } from '@/db/schema'
import type { Mailer } from '@/email/mailer'
import { badRequest, conflict } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { moveDepositDate, subscriptionMoney } from '@/modules/payments/seam'
import { loadProject } from '@/modules/projects/project-access'
import { deliverLetter } from './letter-delivery'
import { issueLetter, letterSnapshot } from './letters'
import { salesRules } from './sales-settings.service'
import {
  lockSubscription,
  type SubscriptionRecord,
  scheduleSubOf,
  seamCtxOf,
  subscriptionTarget,
} from './subscription-access'
import { type At, nowAt } from './subscription-create'
import { getSubscription } from './subscriptions-read'

// Extend offer (slice 3 plan §2, payments question 13): while offered, by up to one offer period
// beyond its current date, before the first instalment, with a reason. The deposit (and charges
// due with it) move to the new date, letter v2 is issued and v1 superseded. Locks the project,
// then the subscription (no unit lock: a receipt or KYC verify locks subscription → unit).

type Ctx = ServiceContext

/** The schedule's live rows as the letter prints them, after the move. */
async function liveRows(tx: DbOrTx, organizationId: string, sub: SubscriptionRecord) {
  const rows = await tx
    .select()
    .from(scheduleRows)
    .where(
      and(
        eq(scheduleRows.organizationId, organizationId),
        eq(scheduleRows.subscriptionId, sub.id),
        isNull(scheduleRows.voidedAt),
      ),
    )
    .orderBy(asc(scheduleRows.version), asc(scheduleRows.position))
  const rate = sub.fxRate
  const out: ScheduleRow[] = rows.map((r) => ({
    position: r.position,
    kind: r.kind,
    instalmentNumber: r.instalmentNumber,
    chargeIndex: null,
    label: r.label,
    dueOn: r.dueOn,
    amount: r.amount,
    currency: r.currency as ScheduleRow['currency'],
    amountNgn: r.currency === 'NGN' ? r.amount : rate ? displayAmountNgn(r.amount, rate) : null,
  }))
  const total = rows.reduce((s, r) => s.plus(r.amount), new Decimal(0))
  return {
    rows: out,
    total: toMoneyString(total),
    totalNgn: rate ? displayAmountNgn(total.toFixed(2), rate) : toMoneyString(total),
  }
}

export async function extendOffer(
  ctx: Ctx,
  input: z.output<typeof extendOfferInput>,
  deps: { mailer: Mailer },
  at: At = nowAt(),
): Promise<SubscriptionDetail> {
  const letter = await ctx.db.transaction(async (tx) => {
    const [ref] = await tx
      .select({ projectId: subscriptions.projectId })
      .from(subscriptions)
      .where(
        and(eq(subscriptions.organizationId, ctx.organizationId), eq(subscriptions.id, input.id)),
      )
    // The project's lock comes first (lock order); out of scope is NOT_FOUND either way.
    if (ref) await loadProject(tx, ctx, ref.projectId, { lock: true })
    const sub = await lockSubscription(tx, ctx, input.id)
    if (sub.status !== 'offered') {
      throw conflict('not_offered', 'Only an offer waiting for its deposit can be extended.')
    }
    if (sub.version !== input.expectedVersion) {
      throw conflict(
        'stale',
        'This subscription changed a moment ago. Check the latest, then try again.',
      )
    }
    if (input.until < at.today) throw badRequest('date_in_past', 'Pick today or a later date.')
    if (input.until <= sub.offerValidUntil) {
      throw badRequest(
        'extend_too_far',
        `Pick a date after the current one, ${dueDateText(sub.offerValidUntil)}.`,
      )
    }
    const { offerDays } = await salesRules(tx, ctx.organizationId)
    const latest = addDays(sub.offerValidUntil, offerDays)
    if (input.until > latest) {
      throw badRequest(
        'extend_too_far',
        `Extend by up to ${offerDays} days at a time: ${dueDateText(latest)} at the latest.`,
      )
    }
    const money = (await subscriptionMoney(tx, ctx.organizationId, [sub], at.today)).get(sub.id)
    if (sub.offerValidUntil < at.today && money?.received === '0.00') {
      throw conflict(
        'not_offered',
        `This offer ended on ${dueDateText(sub.offerValidUntil)} with nothing received. Start a new subscription.`,
      )
    }
    const seam = seamCtxOf(ctx)
    await moveDepositDate(tx, seam, scheduleSubOf(sub), input.until)
    const [updated] = await tx
      .update(subscriptions)
      .set({
        offerValidUntil: input.until,
        offerExtendedAt: at.now,
        offerExtendedByUserId: ctx.user.id,
        offerExtensionReason: input.reason,
        version: sql`${subscriptions.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(
        and(eq(subscriptions.organizationId, ctx.organizationId), eq(subscriptions.id, sub.id)),
      )
      .returning()
    if (!updated) throw new Error('extendOffer: the locked subscription vanished')
    const [last] = await tx
      .select({ number: max(salesDocuments.number), version: max(salesDocuments.version) })
      .from(salesDocuments)
      .where(
        and(
          eq(salesDocuments.organizationId, ctx.organizationId),
          eq(salesDocuments.subscriptionId, sub.id),
          eq(salesDocuments.kind, 'letter_of_offer'),
        ),
      )
    if (!last?.number || !last.version) throw new Error('extendOffer: the offer has no letter')
    const next = { number: last.number, version: last.version + 1 }
    const snapshot = await letterSnapshot(
      tx,
      seam,
      updated,
      { ...next, issuedOn: at.today, issuedByName: ctx.user.name },
      await liveRows(tx, ctx.organizationId, updated),
    )
    const issued = await issueLetter(
      tx,
      { ...seam, userId: ctx.user.id },
      updated,
      'letter_of_offer',
      snapshot,
      next,
    )
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.subscription.offer_extended',
      actor: actorOf(ctx),
      target: subscriptionTarget(sub),
      before: { offerValidUntil: sub.offerValidUntil },
      after: { offerValidUntil: input.until },
      metadata: {
        projectId: sub.projectId,
        entityId: sub.entityId,
        unitId: sub.unitId,
        reason: input.reason,
      },
    })
    return issued
  })
  await deliverLetter(ctx, deps.mailer, 'letter_of_offer', {
    letterId: letter.id,
    emailLetter: input.emailLetter,
  })
  return getSubscription(ctx, input.id, at.today)
}
