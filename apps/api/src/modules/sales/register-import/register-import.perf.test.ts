import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { logger } from '@/lib/logger'
import {
  AS_AT,
  dmy,
  registerWorld,
  soldRow,
  stage,
  tableCounts,
  unsoldRow,
} from './register-import.test-world'

// The 2,000-row budget (plan §8 Performance): 1,000 sold on 24 months with paid to date and
// 1,000 unsold. Check, Import and Undo each in one request, within the plan's limits. Before
// 0073/0074 the deferred schedule check alone took over a minute at this size.

const SOLD = 1_000

// Heavy (30,000 rows committed) and timing-bound, so it runs alone on demand, like the audit log's
// perf test: `PERF=1 pnpm --filter @vento/api exec vitest run register-import.perf`.
describe.skipIf(process.env.PERF !== '1')('a 2,000-row sales register', () => {
  // Committed on the real pool (as the concurrency tests are), so each step's deferred checks
  // (a schedule's rows balance its sale) run inside the timing, as they do in production.
  it('checks, imports within 15 s and undoes within 4 s', { timeout: 120_000 }, async () => {
    const w = await registerWorld(db)
    const c = w.client()
    const rows = [
      ...Array.from({ length: SOLD }, (_, i) => soldRow(i + 1)),
      ...Array.from({ length: SOLD }, (_, i) => unsoldRow(i + 1)),
    ]
    const before = await tableCounts(db, w.org.id)
    const jobId = await stage(c, w.vg.id, rows)
    let t = performance.now()
    const counts = await c.sales.registerImport.check({ jobId })
    const checkMs = performance.now() - t
    expect(counts).toMatchObject({ ready: 2_000, needsFix: 0, sales: SOLD })
    t = performance.now()
    await c.sales.registerImport.rows({ jobId, page: 1, pageSize: 50 })
    const rowsMs = performance.now() - t
    t = performance.now()
    const out = await c.sales.registerImport.commit({ jobId })
    const commitMs = performance.now() - t
    expect(out.summary.sales).toBe(SOLD)
    t = performance.now()
    await c.sales.registerImport.undo({ jobId })
    const undoMs = performance.now() - t
    expect(await tableCounts(db, w.org.id)).toEqual(before)
    logger.info('sales register import perf ms (2,000 rows)', {
      check: Math.round(checkMs),
      rowsPage: Math.round(rowsMs),
      import: Math.round(commitMs),
      undo: Math.round(undoMs),
    })
    expect(commitMs).toBeLessThan(15_000)
    expect(undoMs).toBeLessThan(4_000)
  })

  // Slice 6 PR 4: one file of 2,000 sold rows with paid to date and Allocated on used to fail at
  // commit, its receipt_allocations insert binding more than Postgres' 65,535 parameters.
  it('imports and undoes 2,000 sold rows in one file', { timeout: 300_000 }, async () => {
    const w = await registerWorld(db)
    const c = w.client()
    const rows = Array.from({ length: 2 * SOLD }, (_, i) =>
      soldRow(i + 1, i % 2 === 0 ? { allocatedOn: dmy(AS_AT) } : {}),
    )
    const before = await tableCounts(db, w.org.id)
    const jobId = await stage(c, w.vg.id, rows)
    await c.sales.registerImport.check({ jobId })
    let t = performance.now()
    const out = await c.sales.registerImport.commit({ jobId })
    const commitMs = performance.now() - t
    expect(out.summary).toMatchObject({ sales: 2 * SOLD, allocated: SOLD })
    t = performance.now()
    await c.sales.registerImport.undo({ jobId })
    const undoMs = performance.now() - t
    expect(await tableCounts(db, w.org.id)).toEqual(before)
    logger.info('sales register import perf ms (2,000 sold rows)', {
      import: Math.round(commitMs),
      undo: Math.round(undoMs),
    })
  })
})
