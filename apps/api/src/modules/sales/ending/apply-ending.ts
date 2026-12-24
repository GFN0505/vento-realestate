import {
  END_REASON_LABELS,
  endKind,
  endReason,
  lagosTodayIso,
  moneyText,
  refundQuoteView,
  subscriptionRef,
} from '@vento/shared'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { StaleError } from '@/approvals/errors'
import { approvalMetadata, type ExecuteMeta, type ExecuteResult } from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import { contacts, subscriptionEndings, subscriptions, units } from '@/db/schema'
import { conflict, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { holdBooks } from '@/modules/ledger/seam'
import { onSubscriptionEnded, recordRefundDue, subscriptionMoney } from '@/modules/payments/seam'
import { loadProject } from '@/modules/projects/project-access'
import { endAllocation } from '../allocation/end-allocation'
import { voidLetters } from '../letters-void'
import {
  lockSubscription,
  type SubscriptionRecord,
  scheduleSubOf,
  seamCtxOf,
  subscriptionScope,
  subscriptionTarget,
} from '../subscription-access'
import { blockersFrom, endFacts } from './blockers'

// Ending a sale (Sales slice 7 plan §2, decision 0051), in one transaction: at once with nothing
// received, or as the last approval of `sales.subscription.end` (as the maker). Lock order:
// the company's posting lock (shared) → project → the buyer's contact FOR KEY SHARE →
// subscription, then what ending writes (allocation, letters, schedule rows, unit, refund). A
// receipt or KYC verify takes buyer → subscription → unit, and Allocate takes the project first,
// so none of them can cross this order. Everything is checked again under the locks: a request
// can wait days.

export const endPayload = z.object({
  subscriptionId: z.uuid(),
  expectedVersion: z.number().int().min(1),
  kind: endKind,
  reason: endReason,
  note: z.string().min(3).max(500),
  effectiveOn: z.iso.date(),
  /** Worked out by the server when asked and frozen (decision 0051); null with nothing received. */
  quote: refundQuoteView.nullable(),
})
export type EndPayload = z.output<typeof endPayload>

export type EndResult = ExecuteResult & { subscriptionId: string }

const MONEY_MOVED = 'A payment landed after this was asked. Ask again.'

/**
 * The project, the buyer's contact (KEY SHARE) and the subscription, in that order; NOT_FOUND
 * outside the member's scope.
 */
export async function lockForEnding(
  tx: DbOrTx,
  ctx: ServiceContext,
  subscriptionId: string,
): Promise<SubscriptionRecord> {
  const [ref] = await tx
    .select({
      projectId: subscriptions.projectId,
      contactId: subscriptions.contactId,
      entityId: subscriptions.entityId,
    })
    .from(subscriptions)
    .where(and(subscriptionScope(ctx), eq(subscriptions.id, subscriptionId)))
  if (!ref) throw notFound()
  // The company's posting lock before the project: an ending with money posts its refund due.
  await holdBooks(tx, ctx.organizationId, ref.entityId)
  await loadProject(tx, ctx, ref.projectId, { lock: true })
  await tx
    .select({ id: contacts.id })
    .from(contacts)
    .where(and(eq(contacts.organizationId, ctx.organizationId), eq(contacts.id, ref.contactId)))
    .for('key share')
  return lockSubscription(tx, ctx, subscriptionId)
}

/** Everything that may have moved since the request: refuses with StaleError (expires it). */
async function recheck(
  tx: DbOrTx,
  ctx: ServiceContext,
  sub: SubscriptionRecord,
  p: EndPayload,
  meta: ExecuteMeta,
  today: string,
) {
  const ref = subscriptionRef(sub.number)
  if (sub.status !== 'offered' && sub.status !== 'active') {
    throw new StaleError('The sale has ended or is paid in full', {
      note: `${ref} has already ended or is paid in full.`,
    })
  }
  if (sub.version !== p.expectedVersion) {
    throw new StaleError('The sale changed after the request', {
      note: `${ref} changed after this was asked. Ask again.`,
    })
  }
  const money = (await subscriptionMoney(tx, ctx.organizationId, [sub], today)).get(sub.id)
  if (!money) throw new Error('applyEnding: no money read for the locked subscription')
  if (money.received !== (p.quote?.received ?? '0.00')) {
    throw new StaleError('Money moved after the request', { note: MONEY_MOVED })
  }
  const facts = await endFacts(tx, ctx.organizationId, sub, p.kind, money, meta.approvalRequestId)
  const [first] = blockersFrom(facts)
  if (first) throw new StaleError(first.reason, { note: first.message })
  return money
}

export async function applyEnding(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: EndPayload,
  meta: ExecuteMeta,
  today: string = lagosTodayIso(),
): Promise<EndResult> {
  const sub = await lockForEnding(tx, ctx, p.subscriptionId)
  await recheck(tx, ctx, sub, p, meta, today)
  const seam = seamCtxOf(ctx)
  const received = p.quote?.received ?? '0.00'
  const [ending] = await tx
    .insert(subscriptionEndings)
    .values({
      organizationId: ctx.organizationId,
      entityId: sub.entityId,
      projectId: sub.projectId,
      unitId: sub.unitId,
      subscriptionId: sub.id,
      kind: p.kind,
      reason: p.reason,
      note: p.note,
      endedOn: p.effectiveOn,
      statusBefore: sub.status,
      requestedByUserId: ctx.user.id,
      approvalRequestId: meta.approvalRequestId,
      approvedBy: meta.approvalRequestId ? meta.approvedBy : null,
      received,
      currency: sub.currency,
    })
    .returning({ id: subscriptionEndings.id })
  if (!ending) throw new Error('ending insert returned nothing')
  // Status first: the schedule guard then allows no live rows, and the allocation may end.
  await tx
    .update(subscriptions)
    .set({ status: p.kind, version: sql`${subscriptions.version} + 1`, updatedAt: sql`now()` })
    .where(and(eq(subscriptions.organizationId, ctx.organizationId), eq(subscriptions.id, sub.id)))
  await onSubscriptionEnded(tx, seam, scheduleSubOf(sub))
  await voidLetters(tx, seam, sub, 'ended')
  const allocated = await endAllocation(tx, seam, sub, p.kind)
  const [unit] = await tx
    .update(units)
    .set({ status: 'available', updatedAt: sql`now()` })
    .where(
      and(
        eq(units.organizationId, ctx.organizationId),
        eq(units.id, sub.unitId),
        inArray(units.status, ['reserved', 'subscribed', 'allocated']),
      ),
    )
    .returning({ number: units.number })
  // Only a handed-over unit (Estates, R4) gets here today; ending one is a handover question.
  if (!unit) {
    throw conflict(
      'not_endable',
      `${subscriptionRef(sub.number)}'s unit is no longer held by this sale, so it can't be ended here. Ask an owner.`,
    )
  }
  if (p.quote) {
    await recordRefundDue(tx, seam, { ...sub, number: subscriptionRef(sub.number) }, p.quote, {
      id: ending.id,
      endedOn: p.effectiveOn,
      inApproval: meta.approvalRequestId !== null,
    })
  }
  const ref = subscriptionRef(sub.number)
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action:
      p.kind === 'cancelled' ? 'sales.subscription.cancelled' : 'sales.subscription.defaulted',
    actor: seam.actor,
    target: subscriptionTarget(sub),
    before: { status: sub.status },
    after: {
      status: p.kind,
      reason: END_REASON_LABELS[p.reason],
      takesEffectOn: p.effectiveOn,
      ...(p.quote && { received: moneyText(received, p.quote.currency) }),
    },
    metadata: {
      endingId: ending.id,
      reason: p.reason,
      endedOn: p.effectiveOn,
      received,
      currency: sub.currency,
      unitId: sub.unitId,
      allocationEnded: allocated,
      entityId: sub.entityId,
      projectId: sub.projectId,
      ...approvalMetadata(meta),
    },
  })
  const notice =
    p.kind === 'cancelled'
      ? `${ref} cancelled. ${unit.number} is available again.`
      : `${ref} marked as defaulted. ${unit.number} is available again.`
  return { subscriptionId: sub.id, notice, emails: [], afterCommit: null }
}
