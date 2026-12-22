import {
  auditFieldChanges,
  auditWhat,
  isApprovalActionKey,
  OTHER_DETAILS_CHANGED,
  type SubscriptionActivityEvent,
} from '@vento/shared'
import { and, desc, eq, type SQL, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { actionAvailable } from '@/approvals/availability'
import { runQueries } from '@/db/run-queries'
import { auditEvents, subscriptions } from '@/db/schema'
import { notFound } from '@/lib/errors'
import { pageOffset, toPage } from '@/lib/paginate'
import { ACTOR_STANDING, actorFor } from '@/modules/audit/audit-read.service'
import { END_ACTION } from './ending/blockers'
import { RESCHEDULE_ACTION } from './reschedule/action'
import { SUBSCRIPTION_TARGET, subscriptionScope } from './subscription-access'

// A sale's Activity (Sales slice 8 plan §5, question 2: anyone with Sales view on the sale): its
// audit events, newest first, in plain words, on audit_events_org_target_idx, as a unit's. A
// request asked and approved for an ending or a reschedule is said better by the module's own
// event ("Asked to reschedule…", "Payment plan rescheduled…"), so those two are left out; a request
// cancelled, rejected or expired stays, with its action and note so the web can offer **Ask
// again**. Device and IP are never returned.

type Json = Record<string, unknown>
type Features = Pick<ServiceContext['features'], 'has'>

const asJson = (v: unknown): Json | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null

/** Requests whose asked and approved events the module's own events replace. */
const FOLDED: SQL = sql`not (${auditEvents.action} in ('approval.requested', 'approval.approved')
  and coalesce(${auditEvents.metadata}->>'actionKey', '') in (${END_ACTION}, ${RESCHEDULE_ACTION}))`

/** The request an `approval.*` event is about, with its action and expiry note. */
function approvalOf(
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

export async function subscriptionActivity(
  ctx: Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'features'>,
  input: { id: string; page: number; pageSize: number },
) {
  // Scope first: a sale outside it is NOT_FOUND, whatever its trail.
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
  )
  const { limit, offset } = pageOffset(input)
  const [rows, [count]] = await runQueries(ctx.db, [
    () =>
      ctx.db
        .select({
          id: auditEvents.id,
          at: auditEvents.createdAt,
          actorUserId: auditEvents.actorUserId,
          actorName: auditEvents.actorName,
          actorStanding: ACTOR_STANDING,
          action: auditEvents.action,
          before: auditEvents.before,
          after: auditEvents.after,
          metadata: auditEvents.metadata,
        })
        .from(auditEvents)
        .where(where)
        .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
        .limit(limit)
        .offset(offset),
    () => ctx.db.select({ n: sql<number>`count(*)::int` }).from(auditEvents).where(where),
  ])
  const items: SubscriptionActivityEvent[] = rows.map((r) => {
    const metadata = asJson(r.metadata)
    return {
      id: r.id,
      at: r.at.toISOString(),
      actor: actorFor(r),
      action: r.action,
      // Without the label: the page is the sale.
      what: auditWhat(r.action, { targetLabel: null, metadata }),
      changes: auditFieldChanges(asJson(r.before), asJson(r.after)).filter(
        (c) => c.label === OTHER_DETAILS_CHANGED || c.before !== c.after,
      ),
      approval: approvalOf(ctx.features, r.action, metadata),
    }
  })
  return toPage(items, input, count?.n ?? 0)
}
