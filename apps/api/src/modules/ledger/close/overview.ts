import {
  type CloseOverview,
  lagosTodayIso,
  monthEndBefore,
  monthLabel,
  type OverviewRow,
  spanOf,
} from '@vento/shared'
import { and, asc, eq, isNull } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { entityScope } from '@/access/entity-scope'
import { consistentRead } from '@/db/consistent-read'
import { entities } from '@/db/schema'
import { assertCompanyLevel } from '../openings/round'
import { companyLockBase } from './status'

// `close.overview` (Finance slice 6 plan §4, §5 "Status"): every live company in the viewer's
// scope with its lock, why it can't lock, a waiting reopen, and the span a lock through the latest
// ended month-end would cover. No checklist here: the page loads each row's list on its own. One
// snapshot, no history read; a company outside the viewer's companies never appears.

export async function closeOverview(
  ctx: ServiceContext,
  today: string = lagosTodayIso(),
): Promise<CloseOverview> {
  assertCompanyLevel(ctx)
  const through = monthEndBefore(today)
  return consistentRead(ctx.db, async (tx) => {
    const companies = await tx
      .select({ id: entities.id, name: entities.name })
      .from(entities)
      .where(
        and(
          eq(entities.organizationId, ctx.organizationId),
          isNull(entities.archivedAt),
          entityScope(ctx.member, entities.id),
        ),
      )
      .orderBy(asc(entities.name), asc(entities.id))
    const rows: OverviewRow[] = []
    // In sequence: one transaction's connection runs one query at a time anyway.
    for (const c of companies) {
      const lock = await companyLockBase(tx, ctx, { ...c, archived: false }, today)
      // The latest ended month-end on its own, not from `lockable` (capped at 24 months).
      const start = lock.ledgerStartOn
      const after =
        lock.lockedThrough && (!start || lock.lockedThrough > start) ? lock.lockedThrough : start
      const next =
        lock.blocked === null && after !== null && through > after
          ? spanOf(lock.lockedThrough, start, through)
          : null
      rows.push({
        entityId: lock.entityId,
        companyName: lock.companyName,
        state: lock.state,
        lockedThrough: lock.lockedThrough,
        blocked: lock.blocked,
        reopenWaiting: lock.reopenWaiting,
        next,
      })
    }
    return { through, label: monthLabel(through), rows }
  })
}
