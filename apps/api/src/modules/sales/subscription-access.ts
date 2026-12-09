import { subscriptionRef } from '@vento/shared'
import { and, eq, inArray, type SQL, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { entityScope } from '@/access/entity-scope'
import type { DbOrTx } from '@/db/client'
import { type reservations, subscriptions } from '@/db/schema'
import { notFound } from '@/lib/errors'
import type { AuditActor } from '@/modules/audit/audit.service'
import type { SeamCtx } from '@/modules/payments/seam'

// Who reaches which reservation and subscription (slice 3 plan §6): a subscription belongs to the
// project's company (entityScope) and reaches project limits through its project; a reservation
// through its project. Another organization's id, or one outside scope, is NOT_FOUND.

type ScopeCtx = Pick<ServiceContext, 'organizationId' | 'member'>

export const SUBSCRIPTION_TARGET = 'subscription'
export const RESERVATION_TARGET = 'reservation'

/** The sweep and other unattended paths act as the System in the audit trail. */
export const SYSTEM_ACTOR: AuditActor = { userId: null, name: 'System' }

export type SubscriptionRecord = typeof subscriptions.$inferSelect
export type ReservationRecord = typeof reservations.$inferSelect

/** The seam's ctx for a signed-in person. */
export function seamCtxOf(ctx: Pick<ServiceContext, 'organizationId' | 'user'>): SeamCtx {
  return { organizationId: ctx.organizationId, actor: { userId: ctx.user.id, name: ctx.user.name } }
}

function projectLimit(member: ServiceContext['member'], column: typeof subscriptions.projectId) {
  const ids = member.projectIds
  if (ids === null) return undefined
  return ids.length ? inArray(column, ids) : sql`false`
}

/** Subscriptions the member reaches: their company and project limits. */
export function subscriptionScope(ctx: ScopeCtx): SQL {
  return and(
    eq(subscriptions.organizationId, ctx.organizationId),
    entityScope(ctx.member, subscriptions.entityId),
    projectLimit(ctx.member, subscriptions.projectId),
  ) as SQL
}

/** The subscription, in scope, locked for update (NOT_FOUND otherwise). */
export async function lockSubscription(
  tx: DbOrTx,
  ctx: ScopeCtx,
  id: string,
): Promise<SubscriptionRecord> {
  const [row] = await tx
    .select()
    .from(subscriptions)
    .where(and(subscriptionScope(ctx), eq(subscriptions.id, id)))
    .for('update')
  if (!row) throw notFound()
  return row
}

/** The audit target and the seam's view of a subscription. */
export function subscriptionTarget(s: Pick<SubscriptionRecord, 'id' | 'number'>) {
  return { type: SUBSCRIPTION_TARGET, id: s.id, label: subscriptionRef(s.number) }
}

export function scheduleSubOf(
  s: Pick<SubscriptionRecord, 'id' | 'entityId' | 'projectId' | 'number'>,
) {
  return {
    id: s.id,
    entityId: s.entityId,
    projectId: s.projectId,
    number: subscriptionRef(s.number),
  }
}
