import type { AuditRow } from '@vento/shared'
import { and, desc, gte, lt, type SQL, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { runQueries } from '@/db/run-queries'
import { auditEvents } from '@/db/schema'
import { endOfLagosDay } from '@/platform/dates'
import { ACTOR_STANDING, actorFor } from './audit-read.service'

// A record's Activity rows (Ask brick 2, plan §2): the one read behind both a record page's
// Activity and Ask's history parts, so they can't drift. Each page scopes the record, then reads
// its rows here and maps them to its own words; Ask maps the same rows through its allowlists.
// Device and IP are never selected.

type Json = Record<string, unknown>

export const asJson = (v: unknown): Json | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null

/** One audit event of a record, as stored, with who did it as the Activity tab names them. */
export type ActivityRow = {
  id: string
  at: Date
  actor: AuditRow['actor']
  action: string
  before: Json | null
  after: Json | null
  metadata: Json | null
}

export type ActivityRows = { rows: ActivityRow[]; total: number }

/**
 * Optional Lagos days (`YYYY-MM-DD`) that only narrow: `from`'s midnight up to the midnight after
 * `to`. The pages never pass them.
 */
export type ActivityPeriod = { from?: string; to?: string }

export function activityPeriod(p: ActivityPeriod): SQL | undefined {
  return and(
    p.from ? gte(auditEvents.createdAt, new Date(`${p.from}T00:00:00+01:00`)) : undefined,
    p.to ? lt(auditEvents.createdAt, endOfLagosDay(p.to)) : undefined,
  )
}

/** The rows matching `where` (scoped by the caller), newest first, with their total. */
export async function activityRowsWhere(
  db: DbOrTx,
  where: SQL | undefined,
  page: { limit: number; offset: number },
): Promise<ActivityRows> {
  const [rows, [count]] = await runQueries(db, [
    () =>
      db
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
        .limit(page.limit)
        .offset(page.offset),
    () => db.select({ n: sql<number>`count(*)::int` }).from(auditEvents).where(where),
  ])
  return {
    rows: rows.map((r) => ({
      id: r.id,
      at: r.at,
      actor: actorFor(r),
      action: r.action,
      before: asJson(r.before),
      after: asJson(r.after),
      metadata: asJson(r.metadata),
    })),
    total: count?.n ?? 0,
  }
}
