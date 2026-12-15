import { CONTACT_HISTORY_MAX, type ContactHistory, lagosTodayIso } from '@vento/shared'
import { and, desc, eq, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { paymentReminders, salesCalls, subscriptions, users } from '@/db/schema'
import { notFound } from '@/lib/errors'
import { promisedUntilSql } from '../seam'
import { subscriptionScope } from '../subscription-access'
import { readsCallNotes, toSalesCall } from './calls.service'

// The sale's *Calls and reminders* card (Sales slice 7 plan §5): the newest calls (with who logged
// them) and reminders (with who sent a manual one), merged newest first before the limit of 10,
// and the sale's promise. NOT_FOUND outside the sale's company and project limits. Notes only for
// people who chase buyers (Sales create or edit). Never a reminder's message or the email.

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
  const reminders = await ctx.db
    .select({
      r: {
        id: paymentReminders.id,
        kind: paymentReminders.kind,
        status: paymentReminders.status,
        sentOn: paymentReminders.sentOn,
        createdAt: paymentReminders.createdAt,
      },
      byId: users.id,
      byName: users.name,
    })
    .from(paymentReminders)
    .leftJoin(users, eq(users.id, paymentReminders.sentByUserId))
    .where(
      and(
        eq(paymentReminders.organizationId, ctx.organizationId),
        eq(paymentReminders.subscriptionId, subscriptionId),
      ),
    )
    .orderBy(desc(paymentReminders.id))
    .limit(CONTACT_HISTORY_MAX)
  const showNotes = readsCallNotes(ctx.member.permissions)
  const items: ContactHistory['items'] = [
    ...rows.map((r) => ({
      kind: 'call' as const,
      ...toSalesCall(r.call, { id: r.loggedById, name: r.loggedByName }, showNotes),
    })),
    ...reminders.map(({ r, byId, byName }) => ({
      kind: 'reminder' as const,
      id: r.id,
      subscriptionId,
      reminderKind: r.kind,
      status: r.status,
      sentOn: r.sentOn,
      sentBy: byId && byName ? { id: byId, name: byName } : null,
      createdAt: r.createdAt.toISOString(),
    })),
  ]
  // Both ids are uuidv7: newest first by time, then id (a call and a reminder in one instant).
  items.sort((a, b) =>
    a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1,
  )
  return { items: items.slice(0, CONTACT_HISTORY_MAX), promiseOn: sub.promiseOn }
}
