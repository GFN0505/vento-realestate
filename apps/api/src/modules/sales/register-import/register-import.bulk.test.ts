import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { inChunks, rowsPerStatement } from '@/db/bulk'
import { type Db, db } from '@/db/client'
import { receiptAllocations, receipts } from '@/db/schema'
import { withRollback } from '@/test/db'
import { contextFor } from '@/test/factories'
import { throwingDb } from '@/test/throwing-db'
import { commitRegisterImport } from './commit'
import {
  AS_AT,
  dmy,
  registerWorld,
  soldRow,
  stage,
  tableCounts,
} from './register-import.test-world'
import { ANALYZE_FROM_ROWS, refreshImportStatistics, skipWarnings } from './statistics'

// Large imports (slice 6 PR 4): every bulk insert on the commit path writes in chunks under
// Postgres' 65,535 bind parameters (a 2,000-sale file failed there), and Import refreshes the
// planner's statistics after it commits, one run at a time. The 2,000-row file itself is in the
// PERF=1 test; here a small parameter budget makes a few rows cross every chunk boundary.

describe('chunked inserts', () => {
  it('sizes chunks by the row width, and keeps the order', async () => {
    expect(rowsPerStatement(30)).toBe(1_000)
    expect(rowsPerStatement(30, { parameters: 1_000_000 })).toBe(2_184)
    const rows = Array.from({ length: 7 }, (_, i) => ({ a: i, b: i, c: undefined }))
    const sizes: number[] = []
    const out = await inChunks(
      rows,
      async (chunk) => {
        sizes.push(chunk.length)
        return chunk.map((r) => r.a)
      },
      { parameters: 4 },
    )
    // Two defined values a row: two rows a statement.
    expect(sizes).toEqual([2, 2, 2, 1])
    expect(out).toEqual([0, 1, 2, 3, 4, 5, 6])
  })

  it('imports the same records when every insert spans several chunks', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const c = w.client()
      const before = await tableCounts(tx, w.org.id)
      const on = { allocatedOn: dmy(AS_AT) }
      const jobId = await stage(
        c,
        w.vg.id,
        Array.from({ length: 6 }, (_, i) => soldRow(i + 1, on)),
      )
      await c.sales.registerImport.check({ jobId })
      const ctx = await contextFor(tx, w.olumide.user, w.org)
      // 100 parameters: 3 subscriptions, 16 receipt allocations, 6 audits a statement.
      const out = await commitRegisterImport(ctx, { jobId }, new Date(), { parameters: 100 })
      expect(out.summary).toMatchObject({ sales: 6, allocated: 6 })
      const after = await tableCounts(tx, w.org.id)
      expect(after.subscriptions - before.subscriptions).toBe(6)
      expect(after.schedule_rows - before.schedule_rows).toBe(6 * 25)
      expect(after.receipts - before.receipts).toBe(6)
      expect(after.unit_allocations - before.unit_allocations).toBe(6)
      expect(after.receipt_allocations - before.receipt_allocations).toBeGreaterThan(16)
      const [paid] = await tx
        .select({ total: sql<string>`sum(${receiptAllocations.amount})::text` })
        .from(receiptAllocations)
        .innerJoin(receipts, eq(receipts.id, receiptAllocations.receiptId))
        .where(and(eq(receipts.organizationId, w.org.id), eq(receipts.importJobId, jobId)))
      expect(paid?.total).toBe('240000000.00')
      await tx.execute(sql`set constraints all immediate`)
    }))
})

describe('statistics after an import', () => {
  it('leaves a small import to autovacuum', async () => {
    const none = throwingDb() as unknown as Db
    expect(await refreshImportStatistics(none, 'org', ANALYZE_FROM_ROWS - 1)).toBe('small')
  })

  it('analyzes the tables an import fills', async () => {
    expect(await refreshImportStatistics(db, 'org', ANALYZE_FROM_ROWS)).toBe('analyzed')
  })

  it('runs one analyze at a time: a second call meanwhile leaves it', async () => {
    // Hold units' analyze lock so the first call waits inside its run, holding the advisory lock.
    const blocker = await db.$client.connect()
    try {
      await blocker.query('begin')
      await blocker.query('lock table units in share update exclusive mode')
      const first = refreshImportStatistics(db, 'org', ANALYZE_FROM_ROWS)
      await vi.waitFor(
        async () => {
          // On the pool: inside the blocker's transaction pg_stat_activity is a fixed snapshot.
          const { rows } = await db.execute<{ n: number }>(
            sql`select count(*)::int as n from pg_stat_activity
              where query like 'analyze units,%' and wait_event_type = 'Lock'`,
          )
          expect(rows[0]?.n).toBe(1)
        },
        { timeout: 1_500, interval: 20 },
      )
      expect(await refreshImportStatistics(db, 'org', ANALYZE_FROM_ROWS)).toBe('busy')
      await blocker.query('rollback')
      expect(await first).toBe('analyzed')
    } finally {
      await blocker.query('rollback').catch(() => undefined)
      blocker.release()
    }
  })

  it('reports the tables Postgres skipped with a warning', () => {
    const notices = [
      { severity: 'WARNING', message: 'permission denied to analyze "units", skipping it' },
      { severity: 'NOTICE', message: 'something else' },
    ]
    expect(skipWarnings(notices)).toEqual(['permission denied to analyze "units", skipping it'])
  })
})
