import {
  hasPermission,
  lagosTodayIso,
  type logCallInput,
  PROMISE_DATE_MESSAGE,
  promiseDateFits,
  type removeCallNoteInput,
  type SalesCall,
  type SubscriptionStatus,
  subscriptionRef,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { z } from 'zod'
import { assertModulePermission } from '@/access/assert-permission'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { contacts, salesCalls, subscriptions, users } from '@/db/schema'
import { badRequest, conflict, isGuardViolation, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { lockSubscription, subscriptionScope, subscriptionTarget } from '../subscription-access'

// Log call (Sales slice 7 plan §5): one transaction, the 0079 guard checking again. Lock order
// is buyer → subscription (decision 0042, as receipts): the call's foreign key takes KEY SHARE on
// the buyer's contact, and KYC verify (and the import's Undo) hold the contact FOR UPDATE before
// locking the subscription, so the share lock is taken first, then the subscription FOR UPDATE
// (an ending at the same moment is then seen). The audit holds the outcome and the promised date,
// never the note: it can hold anything the buyer said, and the trail is kept for good.

/** Only offered and active sales are chased; the others have ended or are paid in full. */
export function assertCallable(s: { status: SubscriptionStatus; number: number }): void {
  if (s.status === 'offered' || s.status === 'active') return
  const ref = subscriptionRef(s.number)
  if (s.status === 'completed') {
    throw conflict('sale_not_live', `${ref} is paid in full, so there's nothing to chase.`)
  }
  throw conflict('sale_ended', `${ref} has ended, so calls can't be logged on it.`)
}

/** Who chases buyers (Log call is Sales create; Sales edit too) reads call notes. */
export function readsCallNotes(perms: ServiceContext['member']['permissions']): boolean {
  return hasPermission(perms, 'sales', 'create') || hasPermission(perms, 'sales', 'edit')
}

type CallRow = typeof salesCalls.$inferSelect

export function toSalesCall(
  row: CallRow,
  loggedBy: { id: string; name: string },
  showNote: boolean,
): SalesCall {
  return {
    id: row.id,
    subscriptionId: row.subscriptionId,
    outcome: row.outcome,
    note: showNote ? row.note : null,
    hasNote: row.note !== null,
    noteRemoved: row.noteRemovedAt !== null,
    promiseOn: row.promiseOn,
    loggedBy,
    createdAt: row.createdAt.toISOString(),
  }
}

async function lockBuyerKey(tx: DbOrTx, organizationId: string, contactId: string): Promise<void> {
  await tx
    .select({ id: contacts.id })
    .from(contacts)
    .where(and(eq(contacts.organizationId, organizationId), eq(contacts.id, contactId)))
    .for('key share')
}

export async function logCall(
  ctx: ServiceContext,
  input: z.output<typeof logCallInput>,
  today: string = lagosTodayIso(),
): Promise<SalesCall> {
  // The schema checked the window when the request was parsed; check again on the server's
  // day, as midnight in Lagos may have passed since.
  if (input.promiseOn && !promiseDateFits(input.promiseOn, today)) {
    throw badRequest('promise_date', `${PROMISE_DATE_MESSAGE}.`)
  }
  try {
    return await ctx.db.transaction(async (tx) => {
      // Scope first, unlocked (NOT_FOUND outside it), for the buyer; then buyer → subscription.
      const [seen] = await tx
        .select({ contactId: subscriptions.contactId })
        .from(subscriptions)
        .where(and(subscriptionScope(ctx), eq(subscriptions.id, input.subscriptionId)))
      if (!seen) throw notFound()
      await lockBuyerKey(tx, ctx.organizationId, seen.contactId)
      const sub = await lockSubscription(tx, ctx, input.subscriptionId)
      assertCallable(sub)
      const [row] = await tx
        .insert(salesCalls)
        .values({
          organizationId: ctx.organizationId,
          entityId: sub.entityId,
          subscriptionId: sub.id,
          contactId: sub.contactId,
          outcome: input.outcome,
          note: input.note ?? null,
          promiseOn: input.promiseOn ?? null,
          loggedByUserId: ctx.user.id,
        })
        .returning()
      if (!row) throw new Error('call insert failed')
      await recordAudit(tx, {
        organizationId: ctx.organizationId,
        action: 'sales.call.logged',
        actor: actorOf(ctx),
        target: subscriptionTarget(sub),
        metadata: {
          outcome: row.outcome,
          ...(row.promiseOn && { promiseOn: row.promiseOn }),
          entityId: sub.entityId,
          projectId: sub.projectId,
        },
      })
      return toSalesCall(row, { id: ctx.user.id, name: ctx.user.name }, true)
    })
  } catch (error) {
    // Under the subscription's lock the service has already seen a live sale and its own buyer,
    // so the guard can only differ on the day (the database's Lagos date past midnight) for a
    // promise; anything else is the sale ending in a way the lock didn't cover.
    if (isGuardViolation(error, 'sales_calls_flow')) {
      if (input.promiseOn) throw badRequest('promise_date', `${PROMISE_DATE_MESSAGE}.`)
      throw conflict('sale_ended', "This sale has ended, so calls can't be logged on it.")
    }
    throw error
  }
}

/**
 * Remove note (Sales edit or Compliance edit): the note is erased for good (NDPA), the call
 * stays. Idempotent: a call already without a note is returned as it is. The audit names the
 * call, never the text.
 */
export async function removeCallNote(
  ctx: ServiceContext,
  input: z.output<typeof removeCallNoteInput>,
): Promise<SalesCall> {
  const p = ctx.member.permissions
  if (!hasPermission(p, 'sales', 'edit') && !hasPermission(p, 'compliance', 'edit')) {
    await assertModulePermission(ctx, 'sales', 'edit', 'remove call notes')
  }
  return ctx.db.transaction(async (tx) => {
    const [found] = await tx
      .select({ call: salesCalls, sub: subscriptions })
      .from(salesCalls)
      .innerJoin(
        subscriptions,
        and(
          eq(subscriptions.organizationId, salesCalls.organizationId),
          eq(subscriptions.id, salesCalls.subscriptionId),
        ),
      )
      .where(
        and(
          eq(salesCalls.organizationId, ctx.organizationId),
          eq(salesCalls.id, input.callId),
          subscriptionScope(ctx),
        ),
      )
      .for('update', { of: salesCalls })
    if (!found) throw notFound()
    const { call, sub } = found
    const logger = await loggerOf(tx, call.loggedByUserId)
    const show = readsCallNotes(p)
    if (call.noteRemovedAt || call.note === null) return toSalesCall(call, logger, show)
    const [row] = await tx
      .update(salesCalls)
      .set({ note: null, noteRemovedAt: new Date(), noteRemovedByUserId: ctx.user.id })
      .where(and(eq(salesCalls.organizationId, ctx.organizationId), eq(salesCalls.id, call.id)))
      .returning()
    if (!row) throw new Error('note removal failed')
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.call.note_removed',
      actor: actorOf(ctx),
      target: subscriptionTarget(sub),
      metadata: { callId: call.id, entityId: sub.entityId, projectId: sub.projectId },
    })
    return toSalesCall(row, logger, show)
  })
}

async function loggerOf(tx: DbOrTx, userId: string): Promise<{ id: string; name: string }> {
  const [u] = await tx
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(eq(users.id, userId))
  return u ?? { id: userId, name: 'Someone' }
}
