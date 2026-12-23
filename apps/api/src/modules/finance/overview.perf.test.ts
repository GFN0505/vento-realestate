import { writeFileSync } from 'node:fs'
import { lagosMonthOf, lagosTodayIso } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { logger } from '@/lib/logger'
import { contextFor } from '@/test/factories'
import { collectedRows } from './collected'
import { financeOverview } from './overview.service'
import { financePerfWorld, p95, RECEIPTS_PER_SALE, SALES } from './perf.test-world'

// The Finance overview (Finance slice 1 plan §6, §8): read on every open of Finance, so at 2,000
// active sales and 20,000 receipts it stays within 200 ms at p95. Logs EXPLAIN ANALYZE of the
// Collected query.

const RUNS = 20
const BUDGET_MS = 200

// Heavy, so it runs alone on demand: `PERF=1 pnpm --filter @vento/api exec vitest run overview.perf`.
describe.skipIf(process.env.PERF !== '1')('Finance overview at 2,000 active sales', () => {
  it('stays within 200 ms at p95', { timeout: 300_000 }, async () => {
    const w = await financePerfWorld(db)
    const ctx = await contextFor(db, w.org.owner, w.org)
    const today = lagosTodayIso()

    const { rows: plan } = await db.execute<{ 'QUERY PLAN': string }>(sql`explain (analyze, buffers)
      select r.entity_id, r.currency, count(*) from receipts r
      join subscriptions s on s.organization_id = r.organization_id and s.id = r.subscription_id
      where r.organization_id = ${w.org.id} and r.number is not null and r.status <> 'reversed'
        and r.received_on between ${lagosMonthOf(today, -1).from}::date and ${today}::date
      group by r.entity_id, r.currency`)
    const timed = plan.map((r) => r['QUERY PLAN']).join('\n')
    logger.info('collected plan', { plan: timed })
    if (process.env.PERF_OUT) writeFileSync(process.env.PERF_OUT, timed)

    const rows = await collectedRows(
      db,
      ctx,
      undefined,
      lagosMonthOf(today, 0),
      lagosMonthOf(today, -1),
    )
    const counted = rows.reduce((n, r) => n + r.current.count + r.previous.count, 0)
    expect(counted).toBeGreaterThan(0)
    expect(counted).toBeLessThanOrEqual(SALES * RECEIPTS_PER_SALE)
    const out = await financeOverview(ctx, {}, today)
    expect(out.owed?.overdue.sales).toBe(SALES)
    const bytes = Buffer.byteLength(JSON.stringify(out))

    const ms = await p95(RUNS, () => financeOverview(ctx, {}, today))
    logger.info('finance overview p95 ms (2,000 active sales)', { p95: Math.round(ms), bytes })
    if (process.env.PERF_OUT) writeFileSync(`${process.env.PERF_OUT}.p95`, `${ms} ${bytes}`)
    expect(ms).toBeLessThan(BUDGET_MS)
  })
})
