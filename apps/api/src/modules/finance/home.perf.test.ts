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
import { financeHome } from './home.service'

// Finance home (Sales slice 7 plan §8 Performance): read on every Home load, so at 2,000 active
// sales (every one overdue) and 100 ended with a refund due it stays within 200 ms at p95.
// Logs the payload size and EXPLAIN ANALYZE of the refund queue.

const SALES = 2_000
const REFUNDS = 100
const RUNS = 20
const BUDGET_MS = 200

// Heavy (2,000 sales committed through the register import), so it runs alone on demand:
// `PERF=1 pnpm --filter @vento/api exec vitest run home.perf`.
describe.skipIf(process.env.PERF !== '1')('Finance home at 2,000 active sales', () => {
  it('stays within 200 ms at p95', { timeout: 300_000 }, async () => {
    const w = await registerWorld(db)
    const c = w.client()
    const rows = Array.from({ length: SALES }, (_, i) =>
      soldRow(i + 1, { paidToDate: '₦30,000,000' }),
    )
    const jobId = await stage(c, w.vg.id, rows)
    await c.sales.registerImport.check({ jobId })
    await c.sales.registerImport.commit({ jobId })
    // Test-only: end 100 of them with a refund due of everything received (PR 5's ending does
    // this through approvals; its unit, schedule and letter steps are skipped here).
    await db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`
        with ended as (
          update subscriptions set status = 'cancelled', version = version + 1
          where id in (select id from subscriptions where organization_id = ${w.org.id}
            order by id limit ${REFUNDS})
          returning organization_id, id, entity_id, currency)
        insert into refunds (organization_id, entity_id, subscription_id, currency, received,
          received_ngn, terms_percent, kept, due, kept_ngn, due_ngn)
        select organization_id, entity_id, id, currency, 30000000, 30000000, 0, 0, 30000000, 0,
          30000000 from ended`)
    })
    await db.execute(sql`analyze`)
    const ctx = await contextFor(db, w.org.owner, w.org)
    const today = lagosTodayIso()

    const home = await financeHome(ctx, {}, today)
    expect(home.overdue.sales).toBe(SALES - REFUNDS)
    expect(home.refundsDueMore).toBe(REFUNDS - 5)
    const bytes = Buffer.byteLength(JSON.stringify(home))
    logger.info('finance home payload bytes', { bytes })

    const plan = await db.execute<{ 'QUERY PLAN': string }>(sql`explain (analyze, buffers)
      select r.id from refunds r join subscriptions s on s.organization_id = r.organization_id
        and s.id = r.subscription_id
      where r.organization_id = ${w.org.id} and r.due > coalesce((select sum(p.amount)
        from refund_payments p where p.organization_id = r.organization_id
          and p.refund_id = r.id), 0)
      order by r.created_at, r.id limit 5`)
    const text = plan.rows.map((r) => r['QUERY PLAN']).join('\n')
    logger.info('refund queue plan', { plan: text })
    if (process.env.PERF_OUT) writeFileSync(process.env.PERF_OUT, text)

    const times: number[] = []
    for (let i = 0; i < RUNS; i++) {
      const started = performance.now()
      await financeHome(ctx, {}, today)
      times.push(performance.now() - started)
    }
    times.sort((a, b) => a - b)
    const p95 = times[Math.ceil(RUNS * 0.95) - 1] ?? Number.POSITIVE_INFINITY
    logger.info('finance home p95 ms (2,000 active sales)', { p95: Math.round(p95), bytes })
    if (process.env.PERF_OUT) writeFileSync(`${process.env.PERF_OUT}.p95`, `${p95} ${bytes}`)
    expect(p95).toBeLessThan(BUDGET_MS)
  })
})
