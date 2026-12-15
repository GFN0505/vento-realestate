import type { Db } from '@/db/client'
import { logger } from '@/lib/logger'
import { requestScope } from '@/lib/request-scope'

// A big import can grow these tables many times over in one commit, and autovacuum analyzes them
// only later. Until then the planner works from the old row counts: a Home read right after a
// 2,000-sale import hit the 30 s timeout. So Import analyzes them itself, after its transaction
// has committed and its response has gone (the router doesn't wait): ANALYZE inside the import
// would hold each table's analyze lock until commit, queueing other imports and autovacuum.
//
// In production the API connects as `vento_app`, which isn't the tables' owner: without
// `GRANT MAINTAIN` (RUNBOOK §1) Postgres skips each table with only a WARNING, so warnings are
// collected and logged rather than lost.

/** Every table an import fills (unit types and the job's own rows stay small). */
export const IMPORT_TABLES = [
  'units',
  'contacts',
  'buyer_profiles',
  'buyer_kyc',
  'subscriptions',
  'schedule_rows',
  'receipts',
  'receipt_allocations',
  'unit_allocations',
] as const

/** Autovacuum's own base threshold: smaller imports barely move the estimates. */
export const ANALYZE_FROM_ROWS = 50

/** Rows an import wrote (each ready row is one unit, new or existing). */
export const importedRows = (summary: { units: { new: number; existing: number } }): number =>
  summary.units.new + summary.units.existing

/** One analyze at a time across the API: a second import finishing meanwhile leaves it be. */
const LOCK_KEY = "hashtext('sales_register_import_analyze')"

export type AnalyzeOutcome = 'small' | 'busy' | 'analyzed' | 'skipped' | 'failed'

/** A notice as pg reports it (its own type lives in pg-protocol, not a dependency here). */
type Notice = { severity?: string; message?: string }

/** The warnings Postgres raised instead of analyzing (permission, a missing table). */
export function skipWarnings(notices: readonly Notice[]): string[] {
  return notices.filter((n) => n.severity === 'WARNING').map((n) => n.message ?? '')
}

/**
 * Refreshes the planner's statistics after an import of `rows` rows, on its own pool connection
 * in a short transaction: the analyze lock waits at most 2 s (another analyze, a migration) and
 * the whole run 20 s. Never throws: the import has committed, and autovacuum catches up anyway.
 */
export async function refreshImportStatistics(
  db: Db,
  organizationId: string,
  rows: number,
): Promise<AnalyzeOutcome> {
  if (rows < ANALYZE_FROM_ROWS) return 'small'
  // The import's request id still reaches here after the response (async context).
  const ids = { requestId: requestScope().requestId, organizationId }
  const notices: Notice[] = []
  const onNotice = (n: Notice) => {
    notices.push(n)
  }
  const client = await db.$client.connect().catch(() => null)
  if (!client) {
    logger.warn('analyze after import failed', { ...ids, error: 'no connection' })
    return 'failed'
  }
  client.on('notice', onNotice)
  try {
    await client.query('begin')
    const { rows: got } = await client.query<{ locked: boolean }>(
      `select pg_try_advisory_xact_lock(${LOCK_KEY}) as locked`,
    )
    if (!got[0]?.locked) {
      await client.query('rollback')
      return 'busy'
    }
    await client.query("set local lock_timeout = '2s'")
    await client.query("set local statement_timeout = '20s'")
    // Fixed table names, never input.
    await client.query(`analyze ${IMPORT_TABLES.join(', ')}`)
    await client.query('commit')
    const skipped = skipWarnings(notices)
    if (skipped.length === 0) return 'analyzed'
    logger.warn('analyze after import skipped tables', { ...ids, warnings: skipped })
    return 'skipped'
  } catch (e) {
    await client.query('rollback').catch(() => undefined)
    logger.warn('analyze after import failed', {
      ...ids,
      error: e instanceof Error ? e.message : String(e),
    })
    return 'failed'
  } finally {
    client.off('notice', onNotice)
    client.release()
  }
}
