import { auditFieldChanges, auditWhat, OTHER_DETAILS_CHANGED } from '@vento/shared'
import { and, desc, eq, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { runQueries } from '@/db/run-queries'
import { auditEvents, units } from '@/db/schema'
import { pageOffset, toPage } from '@/lib/paginate'
import { ACTOR_STANDING, actorFor } from '@/modules/audit/audit-read.service'
import { projectIdOf } from './sales-access'

// A unit's Activity: its audit events, newest first, in plain words, on
// audit_events_org_target_idx. Device and IP are never returned.

type Json = Record<string, unknown>

const asJson = (v: unknown): Json | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null

export async function unitActivity(
  ctx: ServiceContext,
  input: { id: string; page: number; pageSize: number },
) {
  // Scope first: a unit outside it is NOT_FOUND, whatever its trail.
  await projectIdOf(ctx.db, ctx, units, input.id)
  const where = and(
    eq(auditEvents.organizationId, ctx.organizationId),
    eq(auditEvents.targetType, 'unit'),
    eq(auditEvents.targetId, input.id),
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
  const items = rows.map((r) => ({
    id: r.id,
    at: r.at.toISOString(),
    actor: actorFor(r),
    action: r.action,
    // Without the label: the page is the unit.
    what: auditWhat(r.action, { targetLabel: null, metadata: asJson(r.metadata) }),
    changes: auditFieldChanges(asJson(r.before), asJson(r.after)).filter(
      (c) => c.label === OTHER_DETAILS_CHANGED || c.before !== c.after,
    ),
  }))
  return toPage(items, input, count?.n ?? 0)
}
