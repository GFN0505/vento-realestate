import {
  type Currency,
  hasPermission,
  lagosTodayIso,
  type PendingReschedule,
  type RescheduleHistory,
  type RescheduleRequestView,
  type RescheduleShownRow,
} from '@vento/shared'
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { assertModulePermission } from '@/access/assert-permission'
import type { ServiceContext } from '@/access/context'
import { pendingApprovals } from '@/approvals/pending'
import type { DbOrTx } from '@/db/client'
import { runQueries } from '@/db/run-queries'
import { approvalRequests, scheduleReschedules, subscriptions, users } from '@/db/schema'
import { notFound } from '@/lib/errors'
import { SUBSCRIPTION_TARGET, subscriptionScope } from '../subscription-access'
import { RESCHEDULE_ACTION } from './action'
import { type FrozenLine, frozenLine, reschedulePayload } from './payload'

// What a sale shows of its reschedules (Sales slice 8 plan §5): the one waiting for approval (the
// banner), how often and when it was rescheduled (the card's header), *Earlier schedules* (read
// from the records, never from audit events, 0053), and a request's frozen *Now* and *New* rows
// for the approval detail. Sales view or Finance view reads them, within the sale's company and
// project limits (NOT_FOUND outside them).

type ReadCtx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'user'>
type ScopeCtx = Pick<ServiceContext, 'organizationId' | 'member'>

/** Sales view or Finance view: either reads a sale's schedule history. FORBIDDEN otherwise. */
async function assertCanSee(ctx: ReadCtx): Promise<void> {
  const p = ctx.member.permissions
  if (hasPermission(p, 'sales', 'view') || hasPermission(p, 'finance', 'view')) return
  await assertModulePermission(ctx, 'sales', 'view', 'see payment plans')
}

/** The sale in scope (NOT_FOUND otherwise): its id and currency. */
async function saleInScope(db: DbOrTx, ctx: ScopeCtx, id: string) {
  const [row] = await db
    .select({ id: subscriptions.id, currency: subscriptions.currency })
    .from(subscriptions)
    .where(and(subscriptionScope(ctx), eq(subscriptions.id, id)))
  if (!row) throw notFound()
  return row
}

const shown = (l: FrozenLine): RescheduleShownRow => ({
  label: l.label,
  dueOn: l.dueOn,
  amount: l.amount,
  paid: l.paid,
  part: l.part,
  status: l.status,
})

/** The banner's request: who decides it now, who asked and when. The caller checked scope. */
export async function pendingRescheduleOf(
  db: DbOrTx,
  ctx: ScopeCtx,
  id: string,
): Promise<PendingReschedule | null> {
  const waiting = (
    await pendingApprovals(db, ctx, RESCHEDULE_ACTION, SUBSCRIPTION_TARGET, [id])
  ).get(id)
  if (!waiting) return null
  const [req] = await db
    .select({ makerName: approvalRequests.makerName })
    .from(approvalRequests)
    .where(
      and(
        eq(approvalRequests.organizationId, ctx.organizationId),
        inArray(approvalRequests.id, [waiting.requestId]),
      ),
    )
  return { ...waiting, askedBy: req?.makerName ?? 'Someone' }
}

/** "rescheduled 20 Dec 2026" and the count of earlier schedules; null when never. */
export async function rescheduledOf(
  db: DbOrTx,
  organizationId: string,
  id: string,
): Promise<{ count: number; lastOn: string } | null> {
  const [row] = await db
    .select({
      count: sql<number>`count(*)::int`,
      lastOn: sql<
        string | null
      >`(max(${scheduleReschedules.createdAt}) at time zone 'Africa/Lagos')::date::text`,
    })
    .from(scheduleReschedules)
    .where(
      and(
        eq(scheduleReschedules.organizationId, organizationId),
        eq(scheduleReschedules.subscriptionId, id),
      ),
    )
  return row && row.count > 0 && row.lastOn ? { count: row.count, lastOn: row.lastOn } : null
}

/** The banner and the card's header together (one round trip each, in parallel). */
export async function rescheduleStateOf(db: DbOrTx, ctx: ScopeCtx, id: string) {
  const [pendingReschedule, rescheduled] = await runQueries(db, [
    () => pendingRescheduleOf(db, ctx, id),
    () => rescheduledOf(db, ctx.organizationId, id),
  ])
  return { pendingReschedule, rescheduled }
}

/** *Earlier schedules*: each replaced version, newest first, with who asked and approved. */
export async function rescheduleHistory(
  ctx: ReadCtx,
  input: { subscriptionId: string },
): Promise<RescheduleHistory> {
  await assertCanSee(ctx)
  const sale = await saleInScope(ctx.db, ctx, input.subscriptionId)
  const rows = await ctx.db
    .select({ r: scheduleReschedules, askedBy: users.name })
    .from(scheduleReschedules)
    .innerJoin(users, eq(users.id, scheduleReschedules.requestedByUserId))
    .where(
      and(
        eq(scheduleReschedules.organizationId, ctx.organizationId),
        eq(scheduleReschedules.subscriptionId, sale.id),
      ),
    )
    .orderBy(desc(scheduleReschedules.toVersion))
  return {
    items: rows.map(({ r, askedBy }) => ({
      version: r.fromVersion,
      months: r.replacedMonths,
      firstDueOn: r.replacedFirstDueOn,
      replacedOn: lagosTodayIso(r.createdAt),
      askedBy,
      approvedBy: [...r.approvedBy].sort((a, b) => a.position - b.position).map((a) => a.name),
      reason: r.reason,
      note: r.note,
      currency: r.currency as Currency,
      // Frozen when it was approved; a row that no longer parses is left out, never guessed.
      rows: (Array.isArray(r.rowsBefore) ? r.rowsBefore : []).flatMap((raw) => {
        const parsed = frozenLine.safeParse(raw)
        return parsed.success ? [shown(parsed.data)] : []
      }),
    })),
  }
}

/** A reschedule request's frozen rows, side by side. NOT_FOUND for another action or scope. */
export async function rescheduleRequestView(
  ctx: ReadCtx,
  input: { requestId: string },
): Promise<RescheduleRequestView> {
  await assertCanSee(ctx)
  const [req] = await ctx.db
    .select({
      status: approvalRequests.status,
      subjectId: approvalRequests.subjectId,
      payload: approvalRequests.payload,
    })
    .from(approvalRequests)
    .where(
      and(
        eq(approvalRequests.organizationId, ctx.organizationId),
        eq(approvalRequests.id, input.requestId),
        eq(approvalRequests.actionKey, RESCHEDULE_ACTION),
        eq(approvalRequests.subjectType, SUBSCRIPTION_TARGET),
      ),
    )
  if (!req) throw notFound()
  await saleInScope(ctx.db, ctx, req.subjectId)
  const parsed = reschedulePayload.safeParse(req.payload)
  if (!parsed.success) throw notFound()
  const p = parsed.data
  return {
    status: req.status,
    subscriptionId: p.subscriptionId,
    inputs: { months: p.inputs.months, nextDueOn: p.inputs.nextDueOn },
    reason: p.inputs.reason,
    note: p.note,
    now: p.before.map(shown),
    new: p.after,
    totals: p.totals,
    currency: p.money.currency,
    rate: p.rate,
  }
}
