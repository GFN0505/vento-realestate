import { auditFieldChanges, auditWhat, OTHER_DETAILS_CHANGED } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { auditEvents, units } from '@/db/schema'
import { pageOffset, toPage } from '@/lib/paginate'
import {
  type ActivityPeriod,
  type ActivityRows,
  activityPeriod,
  activityRowsWhere,
} from '@/modules/audit/activity-rows'
import { projectIdOf } from './sales-access'

// A unit's Activity: its audit events, newest first, in plain words, on
// audit_events_org_target_idx. Device and IP are never returned. Ask brick 2 reads the same rows
// (`unitActivityRows`), so the page and Ask can't disagree on what happened.

type ActivityCtx = Pick<ServiceContext, 'db' | 'organizationId' | 'member'>

/**
 * The unit's Activity rows, newest first, with their total. `from` and `to` (Lagos days) only
 * narrow; the page never passes them. A unit outside scope is NOT_FOUND, whatever its trail.
 */
export async function unitActivityRows(
  ctx: ActivityCtx,
  input: { id: string; limit: number; offset: number } & ActivityPeriod,
): Promise<ActivityRows> {
  await projectIdOf(ctx.db, ctx, units, input.id)
  const where = and(
    eq(auditEvents.organizationId, ctx.organizationId),
    eq(auditEvents.targetType, 'unit'),
    eq(auditEvents.targetId, input.id),
    activityPeriod(input),
  )
  return activityRowsWhere(ctx.db, where, input)
}

export async function unitActivity(
  ctx: ServiceContext,
  input: { id: string; page: number; pageSize: number },
) {
  const { rows, total } = await unitActivityRows(ctx, { id: input.id, ...pageOffset(input) })
  const items = rows.map((r) => ({
    id: r.id,
    at: r.at.toISOString(),
    actor: r.actor,
    action: r.action,
    // Without the label: the page is the unit.
    what: auditWhat(r.action, { targetLabel: null, metadata: r.metadata }),
    changes: auditFieldChanges(r.before, r.after).filter(
      (c) => c.label === OTHER_DETAILS_CHANGED || c.before !== c.after,
    ),
  }))
  return toPage(items, input, total)
}
