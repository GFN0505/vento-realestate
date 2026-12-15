import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { logger } from '@/lib/logger'
import { requestScope } from '@/lib/request-scope'

// A big import can grow these tables many times over in one commit, and autovacuum analyzes them
// only later. Until then the planner works from the old row counts: a Home read right after a
// 2,000-sale import hit the 30 s timeout. So Import analyzes them itself, after its transaction
// commits: ANALYZE inside it would hold each table's analyze lock until commit, queueing other
// organizations' imports (and autovacuum) behind this one.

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

/**
 * Refreshes the planner's statistics after an import of `rows` rows. A failure is logged and
 * swallowed: the import has committed, and the statistics catch up with autovacuum anyway.
 */
export async function refreshImportStatistics(
  db: DbOrTx,
  organizationId: string,
  rows: number,
): Promise<boolean> {
  if (rows < ANALYZE_FROM_ROWS) return false
  try {
    // Fixed table names, never input.
    await db.execute(sql.raw(`analyze ${IMPORT_TABLES.join(', ')}`))
    return true
  } catch (e) {
    logger.warn('analyze after import failed', {
      requestId: requestScope().requestId,
      organizationId,
      error: e instanceof Error ? e.message : String(e),
    })
    return false
  }
}
