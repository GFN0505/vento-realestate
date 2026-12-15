import { lagosTodayIso, listSubscriptionsInput } from '@vento/shared'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { contacts, projectLetterTerms } from '@/db/schema'
import { logger } from '@/lib/logger'
import {
  registerWorld,
  soldRow,
  stage,
} from '@/modules/sales/register-import/register-import.test-world'
import { salesHome } from '@/modules/sales/sales-home.service'
import { listSubscriptions } from '@/modules/sales/subscriptions-read'
import { contextFor, createKyc } from '@/test/factories'
import { allocationQueueQuery } from './allocation-queue'

// Home's budget with the allocation queue (slice 6 plan §8 Performance): 2,000 active sales, 300
// of them ready (52% paid, KYC verified), and Sales Home and the "Ready to allocate" list chip
// stay within 200 ms at p95.

const SALES = 2_000
const READY = 300
const RUNS = 20
const BUDGET_MS = 200

/** The query with its parameters inlined, for EXPLAIN (test-only: values are our own ids). */
function inline(q: { sql: string; params: unknown[] }): string {
  return q.sql.replace(/\$(\d+)/g, (_, n) => `'${String(q.params[Number(n) - 1])}'`)
}

async function p95(run: () => Promise<unknown>): Promise<number> {
  const times: number[] = []
  for (let i = 0; i < RUNS; i++) {
    const started = performance.now()
    await run()
    times.push(performance.now() - started)
  }
  times.sort((a, b) => a - b)
  return times[Math.ceil(RUNS * 0.95) - 1] ?? Number.POSITIVE_INFINITY
}

// Heavy (2,000 sales committed through the register import) and timing-bound, so it runs alone on
// demand: `PERF=1 pnpm --filter @vento/api exec vitest run allocation.perf`.
describe.skipIf(process.env.PERF !== '1')('Home at 2,000 active sales', () => {
  it('lists ready for allocation within 200 ms at p95', { timeout: 300_000 }, async () => {
    const w = await registerWorld(db)
    const c = w.client()
    const rows = Array.from({ length: SALES }, (_, i) =>
      soldRow(i + 1, i < READY ? { paidToDate: '₦45,000,000' } : {}),
    )
    // Two files of 1,000: one commit of 2,000 sold rows overruns Postgres' bind limit (65,535
    // parameters) in the import's receipt_allocations insert, a slice 5 limit reported apart.
    for (const [i, part] of [rows.slice(0, SALES / 2), rows.slice(SALES / 2)].entries()) {
      const jobId = await stage(c, w.vg.id, part, { sha: String(i).repeat(64) })
      await c.sales.registerImport.check({ jobId })
      await c.sales.registerImport.commit({ jobId })
    }

    const names = rows.slice(0, READY).map((r) => String(r.buyerName))
    const buyers = await db
      .select({ id: contacts.id, kind: contacts.kind })
      .from(contacts)
      .where(and(eq(contacts.organizationId, w.org.id), inArray(contacts.name, names)))
    expect(buyers).toHaveLength(READY)
    for (const [i, b] of buyers.entries()) {
      await createKyc(db, w.org, b, {
        savedBy: w.grace.user,
        status: 'verified',
        decidedBy: w.org.owner,
        number: `B${String(10_000_000 + i)}`,
      })
    }

    await db.insert(projectLetterTerms).values({
      organizationId: w.org.id,
      projectId: w.vg.id,
      body: '1. Sample terms for tests.',
      updatedByUserId: w.org.owner.id,
    })
    const ctx = await contextFor(db, w.grace.user, w.org)
    // Steady state: autovacuum analyzes after a bulk load like this. Without fresh statistics the
    // planner can walk schedule_rows_due_idx per sale (reported with slice 6 PR 2).
    await db.execute(sql`analyze`)
    const plan = await db.execute<{ 'QUERY PLAN': string }>(
      sql`explain ${sql.raw(inline(allocationQueueQuery(ctx, {}, 50, 'always', lagosTodayIso()).toSQL()))}`,
    )
    logger.info('allocation queue plan', { plan: plan.rows.map((r) => r['QUERY PLAN']).join('\n') })
    const home = await salesHome(ctx, {})
    expect(home.queue.allocations).toHaveLength(5)
    expect(home.queue.allocationsMore).toBe(READY - 5)
    const chip = listSubscriptionsInput.parse({ chip: 'ready_to_allocate', pageSize: 50 })
    expect((await listSubscriptions(ctx, chip)).total).toBe(READY)

    const timings = {
      home: await p95(() => salesHome(ctx, {})),
      readyChip: await p95(() => listSubscriptions(ctx, chip)),
    }
    logger.info('allocation perf p95 ms (2,000 active sales)', {
      home: Math.round(timings.home),
      readyChip: Math.round(timings.readyChip),
    })
    expect(timings.home).toBeLessThan(BUDGET_MS)
    expect(timings.readyChip).toBeLessThan(BUDGET_MS)
  })
})
