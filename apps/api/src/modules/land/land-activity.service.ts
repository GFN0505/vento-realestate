import { auditFieldChanges, auditWhat, type TimelineEvent } from '@vento/shared'
import { and, eq, inArray, ne, or } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { auditEvents, encumbrances } from '@/db/schema'
import { pageOffset, toPage } from '@/lib/paginate'
import {
  type ActivityPeriod,
  type ActivityRow,
  type ActivityRows,
  activityPeriod,
  activityRowsWhere,
} from '@/modules/audit/activity-rows'
import { loadParcel } from './land-access'
import { hiddenOnlyEdits, viewLandEvents } from './land-visibility'

// A parcel's Activity (the first record timeline): its audit events and its encumbrances'
// approval events, newest first, in plain words, on audit_events_org_target_idx. Device and IP
// are never returned; links issued are access records, not changes, so they stay in the audit
// log only. Ask brick 2 reads the same rows (`parcelActivityRows`), so the page and Ask can't
// disagree on what happened.

type ActivityCtx = Pick<ServiceContext, 'db' | 'organizationId' | 'member'>

/**
 * The parcel's Activity rows, newest first, with their total, as this viewer may read them:
 * edits of only hidden fields left out in SQL (`hiddenOnlyEdits`, so totals stay right), then
 * hidden keys stripped and companies named (`viewLandEvents`). `from` and `to` (Lagos days) only
 * narrow; the page never passes them. A parcel outside scope is NOT_FOUND, whatever its trail.
 */
export async function parcelActivityRows(
  ctx: ActivityCtx,
  input: { id: string; limit: number; offset: number } & ActivityPeriod,
): Promise<ActivityRows> {
  const parcel = await loadParcel(ctx.db, ctx, input.id)
  // The engine aims a clearing request's events at the encumbrance (its subject), so Activity
  // reads those too: "Asked for approval", "Approved step 1", "Rejected", "Request expired".
  const encumbranceIds = (
    await ctx.db
      .select({ id: encumbrances.id })
      .from(encumbrances)
      .where(
        and(
          eq(encumbrances.organizationId, ctx.organizationId),
          eq(encumbrances.parcelId, parcel.id),
        ),
      )
  ).map((r) => r.id)
  const where = and(
    eq(auditEvents.organizationId, ctx.organizationId),
    or(
      and(eq(auditEvents.targetType, 'parcel'), eq(auditEvents.targetId, parcel.id)),
      encumbranceIds.length > 0
        ? and(
            eq(auditEvents.targetType, 'encumbrance'),
            inArray(auditEvents.targetId, encumbranceIds),
          )
        : undefined,
    ),
    ne(auditEvents.action, 'land.document.link_issued'),
    hiddenOnlyEdits(ctx.member),
    activityPeriod(input),
  )
  const { rows, total } = await activityRowsWhere(ctx.db, where, input)
  return { rows: await viewLandEvents(ctx.db, ctx, rows), total }
}

/**
 * The request titles of the page's approval events ("Clear caveat · Plot 22"), by event id. The
 * page only: a title names the parcel, which Ask never does.
 */
async function requestTitles(
  db: DbOrTx,
  organizationId: string,
  rows: readonly ActivityRow[],
): Promise<Map<string, string>> {
  const ids = rows.filter((r) => r.action.startsWith('approval.')).map((r) => r.id)
  if (ids.length === 0) return new Map()
  const found = await db
    .select({ id: auditEvents.id, label: auditEvents.targetLabel })
    .from(auditEvents)
    .where(and(eq(auditEvents.organizationId, organizationId), inArray(auditEvents.id, ids)))
  return new Map(found.flatMap((r) => (r.label ? [[r.id, r.label] as const] : [])))
}

export async function parcelActivity(
  ctx: ActivityCtx,
  input: { id: string; page: number; pageSize: number },
): Promise<{ items: TimelineEvent[]; page: number; pageSize: number; total: number }> {
  const { rows, total } = await parcelActivityRows(ctx, { id: input.id, ...pageOffset(input) })
  const titles = await requestTitles(ctx.db, ctx.organizationId, rows)
  const items = rows.map(
    (r): TimelineEvent => ({
      id: r.id,
      at: r.at.toISOString(),
      actor: r.actor,
      action: r.action,
      // Without the parcel's name: the page is the parcel. An approval event keeps its request's
      // title ("Approved step 1: Clear caveat · Plot 22"), or it wouldn't say what was approved.
      what: auditWhat(r.action, { targetLabel: titles.get(r.id) ?? null, metadata: r.metadata }),
      changes: auditFieldChanges(r.before, r.after),
    }),
  )
  return toPage(items, input, total)
}
