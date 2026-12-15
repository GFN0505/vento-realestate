import { CONTACT_HISTORY_MAX, type ContactHistory, lagosTodayIso } from '@vento/shared'
import { and, desc, eq, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { salesCalls, subscriptions, users } from '@/db/schema'
import { notFound } from '@/lib/errors'
import { promisedUntilSql } from '../seam'
import { subscriptionScope } from '../subscription-access'

// The sale's *Calls and reminders* card (Sales slice 7 plan §5): the newest calls with who logged
// them, and the sale's promise. NOT_FOUND outside the sale's company and project limits.
// Reminders join in payments slice 4.

type ReadCtx = Pick<ServiceContext, 'db' | 'organizationId' | 'member'>

export async function contactHistory(
  ctx: ReadCtx,
  subscriptionId: string,
  today: string = lagosTodayIso(),
): Promise<ContactHistory> {
  const [sub] = await ctx.db
    .select({ promiseOn: promisedUntilSql(sql`${subscriptions}`, today) })
    .from(subscriptions)
    .where(and(subscriptionScope(ctx), eq(subscriptions.id, subscriptionId)))
  if (!sub) throw notFound()
  const rows = await ctx.db
    .select({
      id: salesCalls.id,
      subscriptionId: salesCalls.subscriptionId,
      outcome: salesCalls.outcome,
      note: salesCalls.note,
      promiseOn: salesCalls.promiseOn,
      loggedById: users.id,
      loggedByName: users.name,
      createdAt: salesCalls.createdAt,
    })
    .from(salesCalls)
    .innerJoin(users, eq(users.id, salesCalls.loggedByUserId))
    .where(
      and(
        eq(salesCalls.organizationId, ctx.organizationId),
        eq(salesCalls.subscriptionId, subscriptionId),
      ),
    )
    .orderBy(desc(salesCalls.createdAt), desc(salesCalls.id))
    .limit(CONTACT_HISTORY_MAX)
  return {
    items: rows.map((r) => ({
      kind: 'call' as const,
      id: r.id,
      subscriptionId: r.subscriptionId,
      outcome: r.outcome,
      note: r.note,
      promiseOn: r.promiseOn,
      loggedBy: { id: r.loggedById, name: r.loggedByName },
      createdAt: r.createdAt.toISOString(),
    })),
    promiseOn: sub.promiseOn,
  }
}
