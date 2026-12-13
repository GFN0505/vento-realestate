import { subscriptionRef } from '@vento/shared'
import { and, eq, inArray, type SQL, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { entityScope } from '@/access/entity-scope'
import type { DbOrTx } from '@/db/client'
import { subscriptions } from '@/db/schema'
import { notFound } from '@/lib/errors'

// Who reaches which subscription's money and which receipt (payments plan §6): the subscription's
// company (entityScope) and project limits. Another organization's id, or one outside scope, is
// NOT_FOUND. Payments' own copy of the rule (decision 0042: no reach into modules/sales).

export type ScopeCtx = Pick<ServiceContext, 'organizationId' | 'member'>

export type MoneySubscription = typeof subscriptions.$inferSelect

export const RECEIPT_TARGET = 'receipt'

function projectLimit(ctx: ScopeCtx): SQL | undefined {
  const ids = ctx.member.projectIds
  if (ids === null) return undefined
  return ids.length ? inArray(subscriptions.projectId, ids) : sql`false`
}

/** Subscriptions the member reaches: their companies and projects. */
export function moneyScope(ctx: ScopeCtx): SQL {
  return and(
    eq(subscriptions.organizationId, ctx.organizationId),
    entityScope(ctx.member, subscriptions.entityId),
    projectLimit(ctx),
  ) as SQL
}

/** The subscription in scope, unlocked (NOT_FOUND otherwise). */
export async function subscriptionInScope(
  db: DbOrTx,
  ctx: ScopeCtx,
  id: string,
): Promise<MoneySubscription> {
  const [row] = await db
    .select()
    .from(subscriptions)
    .where(and(moneyScope(ctx), eq(subscriptions.id, id)))
  if (!row) throw notFound()
  return row
}

/** The subscription as it is now (after `lockForMoney`): its committed status, never a stale read. */
export async function subscriptionNow(
  db: DbOrTx,
  organizationId: string,
  id: string,
): Promise<MoneySubscription> {
  const [row] = await db
    .select()
    .from(subscriptions)
    .where(and(eq(subscriptions.organizationId, organizationId), eq(subscriptions.id, id)))
  if (!row) throw notFound()
  return row
}

export const subscriptionNumber = (s: Pick<MoneySubscription, 'number'>) =>
  subscriptionRef(s.number)
