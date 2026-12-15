import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { inChunks, rowsPerStatement, withParameterBudget } from '@/db/bulk'
import type { DbOrTx } from '@/db/client'
import { receiptAllocations, receipts } from '@/db/schema'
import { withRollback } from '@/test/db'
import { throwingDb } from '@/test/throwing-db'
import {
  AS_AT,
  dmy,
  registerWorld,
  soldRow,
  stage,
  tableCounts,
  unsoldRow,
} from './register-import.test-world'
import { ANALYZE_FROM_ROWS, refreshImportStatistics } from './statistics'

// Large imports (slice 6 PR 4): every bulk insert on the commit path writes in chunks under
// Postgres' 65,535 bind parameters (a 2,000-sale file failed there), and Import refreshes the
// planner's statistics after it commits. The 2,000-row file itself is in the PERF=1 test; here a
// small parameter budget makes a few rows cross every chunk boundary.

describe('chunked inserts', () => {
  it('sizes chunks by the row width, and keeps the order', async () => {
    expect(rowsPerStatement(30)).toBe(1_000)
    const rows = Array.from({ length: 7 }, (_, i) => ({ a: i, b: i, c: undefined }))
    const sizes: number[] = []
    const out = await withParameterBudget(4, () =>
      inChunks(rows, async (chunk) => {
        sizes.push(chunk.length)
        return chunk.map((r) => r.a)
      }),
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
      // 100 parameters: 3 subscriptions, 16 receipt allocations, 8 schedule rows a statement.
      const out = await withParameterBudget(100, () => c.sales.registerImport.commit({ jobId }))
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

const estimate = async (tx: DbOrTx, table: string) => {
  const { rows } = await tx.execute<{ estimated: number; counted: number }>(sql`
    select (select reltuples::bigint::int from pg_class where oid = ${table}::regclass) as estimated,
      (select count(*)::int from ${sql.identifier(table)}) as counted`)
  return rows[0]
}

describe('statistics after an import', () => {
  it('analyzes the tables it filled once the import has committed', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const c = w.client()
      const rows = [
        soldRow(1, { allocatedOn: dmy(AS_AT) }),
        ...Array.from({ length: ANALYZE_FROM_ROWS }, (_, i) => unsoldRow(i + 1)),
      ]
      const jobId = await stage(c, w.vg.id, rows)
      await c.sales.registerImport.check({ jobId })
      await c.sales.registerImport.commit({ jobId })
      // ANALYZE counts this transaction's own rows, which no earlier estimate could have seen.
      const u = await estimate(tx, 'unit_allocations')
      expect(u?.estimated).toBe(u?.counted)
    }))

  it('leaves a small import to autovacuum', async () => {
    expect(await refreshImportStatistics(throwingDb(), 'org', ANALYZE_FROM_ROWS - 1)).toBe(false)
  })
})
