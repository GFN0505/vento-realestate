import { CONTACT_HISTORY_MAX, type ContactHistory, lagosTodayIso } from '@vento/shared'
import { and, desc, eq, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { salesCalls, subscriptions, users } from '@/db/schema'
import { notFound } from '@/lib/errors'
import { promisedUntilSql } from '../seam'
import { subscriptionScope } from '../subscription-access'
import { readsCallNotes, toSalesCall } from './calls.service'

// The sale's *Calls and reminders* card (Sales slice 7 plan §5): the newest calls with who logged
// them, and the sale's promise. NOT_FOUND outside the sale's company and project limits. Notes
// only for people who chase buyers (Sales create or edit). Reminders join in payments slice 4.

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
    .select({ call: salesCalls, loggedById: users.id, loggedByName: users.name })
    .from(salesCalls)
    .innerJoin(users, eq(users.id, salesCalls.loggedByUserId))
    .where(
      and(
        eq(salesCalls.organizationId, ctx.organizationId),
        eq(salesCalls.subscriptionId, subscriptionId),
      ),
    )
    // uuidv7: newest by id (two calls in one transaction share created_at).
    .orderBy(desc(salesCalls.id))
    .limit(CONTACT_HISTORY_MAX)
  const showNotes = readsCallNotes(ctx.member.permissions)
  return {
    items: rows.map((r) => ({
      kind: 'call' as const,
      ...toSalesCall(r.call, { id: r.loggedById, name: r.loggedByName }, showNotes),
    })),
    promiseOn: sub.promiseOn,
  }
}
