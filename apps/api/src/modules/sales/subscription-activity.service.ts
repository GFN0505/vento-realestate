import {
  auditFieldChanges,
  auditWhat,
  isApprovalActionKey,
  OTHER_DETAILS_CHANGED,
  type SubscriptionActivityEvent,
} from '@vento/shared'
import { and, eq, type SQL, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { actionAvailable } from '@/approvals/availability'
import { auditEvents, subscriptions } from '@/db/schema'
import { notFound } from '@/lib/errors'
import { pageOffset, toPage } from '@/lib/paginate'
import {
  type ActivityPeriod,
  type ActivityRows,
  activityPeriod,
  activityRowsWhere,
} from '@/modules/audit/activity-rows'
import { hiddenSalesEvents } from '@/modules/audit/audit-read.service'
import { END_ACTION } from './ending/blockers'
import { RESCHEDULE_ACTION } from './reschedule/action'
import { SUBSCRIPTION_TARGET, subscriptionScope } from './subscription-access'

// A sale's Activity (Sales slice 8 plan §5, question 2: anyone with Sales view on the sale): its
// audit events, newest first, in plain words, on audit_events_org_target_idx, as a unit's. A
// request asked and approved for an ending or a reschedule is said better by the module's own
// event ("Asked to reschedule…", "Payment plan rescheduled…"), so those two are left out; a request
// cancelled, rejected or expired stays, with its action and note so the web can offer **Ask
// again**. Device and IP are never returned. Ask brick 2 reads the same rows
// (`subscriptionActivityRows`), so the page and Ask can't disagree on what happened.

type Json = Record<string, unknown>
type Features = Pick<ServiceContext['features'], 'has'>
type ActivityCtx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'features'>

/** Requests whose asked and approved events the module's own events replace. */
const FOLDED: SQL = sql`not (${auditEvents.action} in ('approval.requested', 'approval.approved')
  and coalesce(${auditEvents.metadata}->>'actionKey', '') in (${END_ACTION}, ${RESCHEDULE_ACTION}))`

/**
 * The request an `approval.*` event is about, with its action and expiry note (Ask brick 2 reads
 * it too, for the sale's reschedule wording in `activityLine`).
 */
export function approvalOf(
  features: Features,
  action: string,
  metadata: Json | null,
): SubscriptionActivityEvent['approval'] {
  if (!action.startsWith('approval.') || !metadata) return null
  const requestId = metadata.approvalRequestId
  const actionKey = metadata.actionKey
  if (typeof requestId !== 'string' || typeof actionKey !== 'string') return null
  if (!isApprovalActionKey(actionKey)) return null
  // A request of a feature the organization lacks can't be opened (security L2).
  if (!actionAvailable(features, actionKey)) return null
  return {
    requestId,
    actionKey,
    note: typeof metadata.note === 'string' ? metadata.note : null,
  }
}

/**
 * The sale's Activity rows, scoped and folded, newest first, with their total: the page maps
 * them to its items, Ask (brick 2) through its allowlists. `from` and `to` (Lagos days) only
 * narrow; the page never passes them. A sale outside scope is NOT_FOUND, whatever its trail.
 */
export async function subscriptionActivityRows(
  ctx: ActivityCtx,
  input: { id: string; limit: number; offset: number } & ActivityPeriod,
): Promise<ActivityRows> {
  const [sale] = await ctx.db
    .select({ id: subscriptions.id })
    .from(subscriptions)
    .where(and(subscriptionScope(ctx), eq(subscriptions.id, input.id)))
  if (!sale) throw notFound()
  const where = and(
    eq(auditEvents.organizationId, ctx.organizationId),
    eq(auditEvents.targetType, SUBSCRIPTION_TARGET),
    eq(auditEvents.targetId, sale.id),
    FOLDED,
    // As the audit log: opened signed contracts need Compliance view too (slice 6, question 8).
    hiddenSalesEvents(ctx.member),
    activityPeriod(input),
  )
  return activityRowsWhere(ctx.db, where, input)
}

export async function subscriptionActivity(
  ctx: ActivityCtx,
  input: { id: string; page: number; pageSize: number },
) {
  const { rows, total } = await subscriptionActivityRows(ctx, {
    id: input.id,
    ...pageOffset(input),
  })
  const items: SubscriptionActivityEvent[] = rows.map((r) => ({
    id: r.id,
    at: r.at.toISOString(),
    actor: r.actor,
    action: r.action,
    // Without the label: the page is the sale.
    what: auditWhat(r.action, { targetLabel: null, metadata: r.metadata }),
    changes: auditFieldChanges(r.before, r.after).filter(
      (c) => c.label === OTHER_DETAILS_CHANGED || c.before !== c.after,
    ),
    approval: approvalOf(ctx.features, r.action, r.metadata),
  }))
  return toPage(items, input, total)
}
