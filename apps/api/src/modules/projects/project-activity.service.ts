import { hasPermission, projectActivityLine } from '@vento/shared'
import { and, eq, inArray, ne, notLike } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { auditEvents, parcels } from '@/db/schema'
import { pageOffset, toPage } from '@/lib/paginate'
import {
  type ActivityPeriod,
  type ActivityRow,
  type ActivityRows,
  activityPeriod,
  activityRowsWhere,
} from '@/modules/audit/activity-rows'
import { parcelScope } from '@/modules/land/land-access'
import { loadProject } from './project-access'

// A project's Activity: its audit events, newest first, in plain words, on
// audit_events_org_target_idx. Device and IP are never returned; links issued are access
// records, not changes, so they stay in the audit log. A linked parcel is named as it is now,
// or as "a parcel in a company you can't see". Ask brick 2 reads the same rows
// (`projectActivityRows`), so the page and Ask can't disagree on what happened; Ask never reads
// the parcels' names.

type ActivityCtx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'features'>

const LINK_ACTIONS = new Set(['projects.project.parcel_linked', 'projects.project.parcel_unlinked'])

const linkedParcelId = (r: ActivityRow): string | null => {
  const id = r.metadata?.parcelId
  return LINK_ACTIONS.has(r.action) && typeof id === 'string' ? id : null
}

/** Whether the viewer can open linked parcels at all (Land & title on, and its view). */
function seesParcels(ctx: Pick<ActivityCtx, 'features' | 'member'>): boolean {
  return ctx.features.has('land') && hasPermission(ctx.member.permissions, 'land', 'view')
}

/** The linked parcels the viewer can see now (Land & title view, their companies): ids only. */
async function visibleParcelIds(ctx: ActivityCtx, rows: readonly ActivityRow[]) {
  const ids = [...new Set(rows.flatMap((r) => linkedParcelId(r) ?? []))]
  if (!seesParcels(ctx) || ids.length === 0) return new Set<string>()
  const found = await ctx.db
    .select({ id: parcels.id })
    .from(parcels)
    .where(and(parcelScope(ctx), inArray(parcels.id, ids)))
  return new Set(found.map((r) => r.id))
}

/**
 * The project's Activity rows, newest first, with their total: Sales' type and unit events only
 * for viewers who can see Sales (plan risk 13), and a linked parcel the viewer can't see marked
 * hidden with its reference dropped. `from` and `to` (Lagos days) only narrow; the page never
 * passes them. A project outside scope is NOT_FOUND, whatever its trail.
 */
export async function projectActivityRows(
  ctx: ActivityCtx,
  input: { id: string; limit: number; offset: number } & ActivityPeriod,
): Promise<ActivityRows> {
  const project = await loadProject(ctx.db, ctx, input.id)
  const seesSales =
    ctx.features.has('sales') && hasPermission(ctx.member.permissions, 'sales', 'view')
  const where = and(
    eq(auditEvents.organizationId, ctx.organizationId),
    eq(auditEvents.targetType, 'project'),
    eq(auditEvents.targetId, project.id),
    ne(auditEvents.action, 'projects.file.link_issued'),
    seesSales ? undefined : notLike(auditEvents.action, 'sales.%'),
    activityPeriod(input),
  )
  const { rows, total } = await activityRowsWhere(ctx.db, where, input)
  const visible = await visibleParcelIds(ctx, rows)
  return {
    rows: rows.map((r) => {
      const id = linkedParcelId(r)
      if (id === null || visible.has(id)) return r
      return { ...r, metadata: { ...r.metadata, parcelHidden: true, parcelReference: null } }
    }),
    total,
  }
}

/** Names of the visible linked parcels on the page. The page only: Ask never names a parcel. */
async function parcelNames(
  ctx: ActivityCtx,
  rows: readonly ActivityRow[],
): Promise<Map<string, string>> {
  const ids = [
    ...new Set(
      rows.flatMap((r) => (r.metadata?.parcelHidden === true ? [] : (linkedParcelId(r) ?? []))),
    ),
  ]
  if (!seesParcels(ctx) || ids.length === 0) return new Map()
  const found = await ctx.db
    .select({ id: parcels.id, name: parcels.name })
    .from(parcels)
    .where(and(parcelScope(ctx), inArray(parcels.id, ids)))
  return new Map(found.map((r) => [r.id, r.name]))
}

export async function projectActivity(
  ctx: ActivityCtx,
  input: { id: string; page: number; pageSize: number },
) {
  const { rows, total } = await projectActivityRows(ctx, { id: input.id, ...pageOffset(input) })
  const names = await parcelNames(ctx, rows)
  const items = rows.map((r) => {
    const id = linkedParcelId(r)
    const name = id ? names.get(id) : undefined
    const metadata = name ? { ...r.metadata, parcelName: name } : r.metadata
    // One plain sentence, without the project's name (the page is the project), and only the
    // values that changed under it.
    const line = projectActivityLine({
      action: r.action,
      metadata,
      before: r.before,
      after: r.after,
    })
    return {
      id: r.id,
      at: r.at.toISOString(),
      actor: r.actor,
      action: r.action,
      what: line.what,
      changes: line.changes,
    }
  })
  return toPage(items, input, total)
}
