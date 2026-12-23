import { writeFileSync } from 'node:fs'
import { lagosTodayIso, listOwedInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { logger } from '@/lib/logger'
import { contextFor } from '@/test/factories'
import { listOwed, owedListQuery } from './owed-read'
import { financePerfWorld, p95, SALES } from './perf.test-world'

// Buyers who owe (Finance slice 1 plan §6, §8): at 2,000 active sales (every one owing) and 20,000
// receipts, the first page of 25 stays within 200 ms at p95 and 50 KB. Logs EXPLAIN ANALYZE.

const RUNS = 20
const BUDGET_MS = 200
const BUDGET_BYTES = 50_000

// Heavy, so it runs alone on demand: `PERF=1 pnpm --filter @vento/api exec vitest run owed.perf`.
describe.skipIf(process.env.PERF !== '1')('Buyers who owe at 2,000 active sales', () => {
  it('stays within 200 ms at p95 and 50 KB a page', { timeout: 300_000 }, async () => {
    const w = await financePerfWorld(db)
    const ctx = await contextFor(db, w.org.owner, w.org)
    const today = lagosTodayIso()
    const input = listOwedInput.parse({})

    const plan = await db.execute<{ 'QUERY PLAN': string }>(
      sql`explain (analyze, buffers) ${owedListQuery(ctx, input, today)}`,
    )
    const text = plan.rows.map((r) => r['QUERY PLAN']).join('\n')
    logger.info('owed list plan', { plan: text })
    if (process.env.PERF_OUT) writeFileSync(process.env.PERF_OUT, text)
    const page = await listOwed(ctx, input, today)
    expect(page.total).toBe(SALES)
    expect(page.items).toHaveLength(25)
    const bytes = Buffer.byteLength(JSON.stringify(page))

    const ms = await p95(RUNS, () => listOwed(ctx, input, today))
    logger.info('owed list p95 ms (2,000 active sales)', { p95: Math.round(ms), bytes })
    if (process.env.PERF_OUT) writeFileSync(`${process.env.PERF_OUT}.p95`, `${ms} ${bytes}`)
    expect(bytes).toBeLessThan(BUDGET_BYTES)
    expect(ms).toBeLessThan(BUDGET_MS)
  })
})
