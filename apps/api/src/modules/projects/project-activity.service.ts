import { hasPermission, projectActivityLine } from '@vento/shared'
import { and, desc, eq, inArray, ne, notLike, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { runQueries } from '@/db/run-queries'
import { auditEvents, parcels } from '@/db/schema'
import { pageOffset, toPage } from '@/lib/paginate'
import { ACTOR_STANDING, actorFor } from '@/modules/audit/audit-read.service'
import { parcelScope } from '@/modules/land/land-access'
import { loadProject } from './project-access'

// A project's Activity: its audit events, newest first, in plain words, on
// audit_events_org_target_idx. Device and IP are never returned; links issued are access
// records, not changes, so they stay in the audit log. A linked parcel is named as it is now,
// or as "a parcel in a company you can't see".

type Json = Record<string, unknown>

const asJson = (v: unknown): Json | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null

const LINK_ACTIONS = new Set(['projects.project.parcel_linked', 'projects.project.parcel_unlinked'])

/** Names of the linked parcels the viewer can see now (Land & title view, their companies). */
async function visibleParcelNames(
  ctx: ServiceContext,
  ids: string[],
): Promise<Map<string, string>> {
  const canSee = ctx.features.has('land') && hasPermission(ctx.member.permissions, 'land', 'view')
  if (!canSee || ids.length === 0) return new Map()
  const rows = await ctx.db
    .select({ id: parcels.id, name: parcels.name })
    .from(parcels)
    .where(and(parcelScope(ctx), inArray(parcels.id, ids)))
  return new Map(rows.map((r) => [r.id, r.name]))
}

export async function projectActivity(
  ctx: ServiceContext,
  input: { id: string; page: number; pageSize: number },
) {
  const project = await loadProject(ctx.db, ctx, input.id)
  // Sales' type and unit events show only to viewers who can see Sales (plan risk 13).
  const seesSales =
    ctx.features.has('sales') && hasPermission(ctx.member.permissions, 'sales', 'view')
  const where = and(
    eq(auditEvents.organizationId, ctx.organizationId),
    eq(auditEvents.targetType, 'project'),
    eq(auditEvents.targetId, project.id),
    ne(auditEvents.action, 'projects.file.link_issued'),
    seesSales ? undefined : notLike(auditEvents.action, 'sales.%'),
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
  const parcelIds = rows.flatMap((r) => {
    const id = asJson(r.metadata)?.parcelId
    return LINK_ACTIONS.has(r.action) && typeof id === 'string' ? [id] : []
  })
  const names = await visibleParcelNames(ctx, [...new Set(parcelIds)])
  const items = rows.map((r) => {
    let metadata = asJson(r.metadata)
    if (LINK_ACTIONS.has(r.action) && metadata) {
      const name = names.get(String(metadata.parcelId))
      metadata = name
        ? { ...metadata, parcelName: name }
        : { ...metadata, parcelHidden: true, parcelReference: null }
    }
    // One plain sentence, without the project's name (the page is the project), and only the
    // values that changed under it.
    const line = projectActivityLine({
      action: r.action,
      metadata,
      before: asJson(r.before),
      after: asJson(r.after),
    })
    return {
      id: r.id,
      at: r.at.toISOString(),
      actor: actorFor(r),
      action: r.action,
      what: line.what,
      changes: line.changes,
    }
  })
  return toPage(items, input, count?.n ?? 0)
}
