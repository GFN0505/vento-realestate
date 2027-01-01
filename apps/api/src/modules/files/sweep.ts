import { and, asc, eq, gt, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { files } from '@/db/schema'
import { logger } from '@/lib/logger'
import { incomingKey, reviewKey, type Storage } from '@/storage'
import { HELD_PURPOSES, settleReviewCopies } from './files.records'
import { removeUnattached } from './remove'

const DAY_MS = 24 * 3600_000
const BATCH = 200
/** A safety net, far above a day's uploads: a run never loops for ever. */
const MAX_BATCHES = 500
const FIRST_ID = '00000000-0000-0000-0000-000000000000'

export type SweepResult = {
  /** Unattached uploads removed, row and bytes. */
  deleted: number
  /** Attached files whose `incoming/` copy was removed (the bytes stay in `kept/`). */
  incomingCleared: number
  /** Released files held for review (decision 0047) removed, object and row. */
  reviewRemoved: number
  /** Accept's kept copies whose bucket copy an interrupted Accept left to the sweep (0047). */
  copiesSettled: number
  /** Rows whose bucket call failed; left for the next run. */
  objectsFailed: number
}

/**
 * `pnpm files sweep` (daily, beside `approvals expire`). Across organizations: it's
 * housekeeping and never touches `kept/`.
 * 1. Uploads no record took within 24 hours of finishing (or of starting, if they never did),
 *    rejected ones included, and any left `deleting` by a failed cancel: tombstone, bucket, row
 *    (removeUnattached), so a record attaching one at that moment wins and keeps it.
 * 2. Attached files whose `incoming/` copy is still there: delete it, note when.
 * 0. Accept's kept copies still `copying` (the Accept committed but its bucket copy didn't
 *    finish): copy `review/` → `kept/`, settle the row, release the review file (0047).
 * 3. Files held for review that their record released (`deleting`, decision 0047: an
 *    application's documents, a buyer's bank receipt 90 days after its notice closed): delete
 *    the `review/` object, then the row. Nothing under `kept/` is ever touched.
 * Each row on its own: one failure is logged by file id and counted, and the run goes on. Pages
 * by id, so a row that failed isn't picked again in the same run and the run drains everything.
 */
export async function sweepFiles(
  db: DbOrTx,
  storage: Storage,
  now: Date,
  // Tests pass a small page so "drains more than one batch" needs a dozen rows, not hundreds.
  { batchSize = BATCH }: { batchSize?: number } = {},
): Promise<SweepResult> {
  const result: SweepResult = {
    deleted: 0,
    incomingCleared: 0,
    reviewRemoved: 0,
    copiesSettled: 0,
    objectsFailed: 0,
  }
  // Copies first: settling one releases its review file for the pass below, in the same run.
  // Bounded: a row that keeps failing stays `copying` and is logged on every run.
  const copies = await settleReviewCopies(db, storage, undefined, batchSize * MAX_BATCHES)
  result.copiesSettled = copies.settled
  result.objectsFailed += copies.failed
  await removeStale(db, storage, now, result, batchSize)
  await clearIncoming(db, storage, result, batchSize)
  await removeReleased(db, storage, result, batchSize)
  return result
}

async function removeStale(
  db: DbOrTx,
  storage: Storage,
  now: Date,
  result: SweepResult,
  size: number,
) {
  const cutoff = new Date(now.getTime() - DAY_MS)
  await eachBatch('file_sweep_stale', size, async (after) => {
    const rows = await db
      .select({ id: files.id })
      .from(files)
      .where(
        and(
          isNull(files.attachedAt),
          gt(files.id, after),
          or(
            eq(files.status, 'deleting'),
            lt(sql`coalesce(${files.completedAt}, ${files.createdAt})`, cutoff),
          ),
        ),
      )
      .orderBy(asc(files.id))
      .limit(size)
    for (const row of rows) {
      const outcome = await removeUnattached(db, storage, row.id).catch((error: unknown) => {
        // A database error on one row (e.g. a lock timeout) mustn't stop the run either.
        logger.warn('file_sweep_row_failed', {
          fileId: row.id,
          error: error instanceof Error ? error.name : 'unknown',
        })
        return 'bucket_failed' as const
      })
      if (outcome === 'removed') result.deleted += 1
      if (outcome === 'bucket_failed') result.objectsFailed += 1
    }
    return rows.map((r) => r.id)
  })
}

async function clearIncoming(db: DbOrTx, storage: Storage, result: SweepResult, size: number) {
  await eachBatch('file_sweep_incoming', size, async (after) => {
    const rows = await db
      .select({ id: files.id, organizationId: files.organizationId })
      .from(files)
      .where(
        and(
          isNotNull(files.attachedAt),
          isNull(files.incomingDeletedAt),
          gt(files.id, after),
          // Held-for-review files never had an `incoming/` copy (put straight to `review/`).
          sql`${files.purpose}::text not in ('application_document', 'transfer_proof')`,
        ),
      )
      .orderBy(asc(files.id))
      .limit(size)
    for (const row of rows) {
      try {
        await storage.deleteObject(incomingKey(row.organizationId, row.id))
        await db
          .update(files)
          .set({ incomingDeletedAt: new Date() })
          .where(and(eq(files.id, row.id), isNull(files.incomingDeletedAt)))
        result.incomingCleared += 1
      } catch (error) {
        result.objectsFailed += 1
        logger.warn('file_sweep_incoming_failed', {
          fileId: row.id,
          error: error instanceof Error ? error.name : 'unknown',
        })
      }
    }
    return rows.map((r) => r.id)
  })
}

async function removeReleased(db: DbOrTx, storage: Storage, result: SweepResult, size: number) {
  await eachBatch('file_sweep_review', size, async (after) => {
    const rows = await db
      .select({ id: files.id, organizationId: files.organizationId })
      .from(files)
      .where(
        and(
          eq(files.status, 'deleting'),
          isNotNull(files.attachedAt),
          inArray(files.purpose, [...HELD_PURPOSES]),
          gt(files.id, after),
        ),
      )
      .orderBy(asc(files.id))
      .limit(size)
    for (const row of rows) {
      try {
        // Bucket first: a row left behind is retried; an object left behind would be unseen.
        await storage.deleteObject(reviewKey(row.organizationId, row.id))
        await db
          .delete(files)
          .where(
            and(
              eq(files.organizationId, row.organizationId),
              eq(files.id, row.id),
              eq(files.status, 'deleting'),
            ),
          )
        result.reviewRemoved += 1
      } catch (error) {
        result.objectsFailed += 1
        logger.warn('file_sweep_review_failed', {
          fileId: row.id,
          error: error instanceof Error ? error.name : 'unknown',
        })
      }
    }
    return rows.map((r) => r.id)
  })
}

/** Runs `batch` from the first id until a short page; warns if the safety net stops it. */
async function eachBatch(
  name: string,
  size: number,
  batch: (afterId: string) => Promise<string[]>,
): Promise<void> {
  let after = FIRST_ID
  for (let n = 0; n < MAX_BATCHES; n++) {
    const ids = await batch(after)
    const last = ids.at(-1)
    if (ids.length < size || !last) return
    after = last
  }
  logger.warn('file_sweep_batch_limit', { pass: name, rows: MAX_BATCHES * size })
}
