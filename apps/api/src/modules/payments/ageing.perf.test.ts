import { writeFileSync } from 'node:fs'
import { lagosTodayIso } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { logger } from '@/lib/logger'
import {
  registerWorld,
  soldRow,
  stage,
} from '@/modules/sales/register-import/register-import.test-world'
import { contextFor } from '@/test/factories'
import { overdueTotals, overdueTotalsQuery } from './ageing'

// Overdue totals (Sales slice 7 plan §8 Performance): Sales Home and Finance Home read them on
// every load, so at 2,000 active sales they stay within 200 ms at p95. Logs EXPLAIN ANALYZE.

const SALES = 2_000
const RUNS = 20
const BUDGET_MS = 200

// Heavy (2,000 sales committed through the register import), so it runs alone on demand:
// `PERF=1 pnpm --filter @vento/api exec vitest run ageing.perf`.
describe.skipIf(process.env.PERF !== '1')('overdue totals at 2,000 active sales', () => {
  it('stays within 200 ms at p95', { timeout: 300_000 }, async () => {
    const w = await registerWorld(db)
    const c = w.client()
    // Six months in with ₦30m of ₦85m paid: every sale is behind (the deposit alone is ₦25.5m).
    const rows = Array.from({ length: SALES }, (_, i) =>
      soldRow(i + 1, { paidToDate: '₦30,000,000' }),
    )
    const jobId = await stage(c, w.vg.id, rows)
    await c.sales.registerImport.check({ jobId })
    await c.sales.registerImport.commit({ jobId })
    await db.execute(sql`analyze`)
    const ctx = await contextFor(db, w.grace.user, w.org)
    const today = lagosTodayIso()

    const plan = await db.execute<{ 'QUERY PLAN': string }>(
      sql`explain (analyze, buffers) ${overdueTotalsQuery(ctx, today)}`,
    )
    const text = plan.rows.map((r) => r['QUERY PLAN']).join('\n')
    logger.info('overdue totals plan', { plan: text })
    // The test logger is quiet: PERF_OUT names a file to keep the plan in.
    if (process.env.PERF_OUT) writeFileSync(process.env.PERF_OUT, text)
    const totals = await overdueTotals(db, ctx, today)
    logger.info('overdue totals', { totals })
    expect(totals.byCurrency[0]?.sales).toBe(SALES)

    const times: number[] = []
    for (let i = 0; i < RUNS; i++) {
      const started = performance.now()
      await overdueTotals(db, ctx, today)
      times.push(performance.now() - started)
    }
    times.sort((a, b) => a - b)
    const p95 = times[Math.ceil(RUNS * 0.95) - 1] ?? Number.POSITIVE_INFINITY
    logger.info('overdue totals p95 ms (2,000 active sales)', { p95: Math.round(p95) })
    expect(p95).toBeLessThan(BUDGET_MS)
  })
})
