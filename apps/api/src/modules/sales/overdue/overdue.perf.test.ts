import { writeFileSync } from 'node:fs'
import { lagosTodayIso, listOverdueInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { logger } from '@/lib/logger'
import { contextFor, createMember, createProject } from '@/test/factories'
import { registerWorld, soldRow, stage } from '../register-import/register-import.test-world'
import { salesHome } from '../sales-home.service'
import { listOverdue, overdueHomeQuery, overdueListQuery } from './overdue-read'

// Overdue buyers and Sales Home (Sales slice 7 plan §8 Performance): at 2,000 active sales with
// 300 overdue (100 of them promised to pay today), the list and the whole Home read stay within
// 200 ms at p95, and a page stays under 50 KB. Logs EXPLAIN ANALYZE of both statements.

const SALES = 2_000
const OVERDUE = 300
const PROMISED = 100
const RUNS = 20
const BUDGET_MS = 200
const PAGE_BYTES = 50 * 1024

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

async function explain(name: string, query: ReturnType<typeof sql>) {
  const plan = await db.execute<{ 'QUERY PLAN': string }>(sql`explain (analyze, buffers) ${query}`)
  const text = plan.rows.map((r) => r['QUERY PLAN']).join('\n')
  logger.info(`${name} plan`, { plan: text })
  // The test logger is quiet: PERF_OUT names a file prefix to keep the plans in.
  if (process.env.PERF_OUT) writeFileSync(`${process.env.PERF_OUT}.${name}.txt`, text)
}

// Heavy (2,000 sales committed through the register import), so it runs alone on demand:
// `PERF=1 pnpm --filter @vento/api exec vitest run overdue.perf`.
describe.skipIf(process.env.PERF !== '1')('overdue buyers and Home at 2,000 active sales', () => {
  it('stay within 200 ms at p95 and 50 KB a page', { timeout: 600_000 }, async () => {
    const w = await registerWorld(db)
    const c = w.client()
    // Six months in: ₦30m paid is behind (the deposit alone is ₦25.5m), ₦40m is up to date.
    const rows = Array.from({ length: SALES }, (_, i) =>
      soldRow(i + 1, i < OVERDUE ? { paidToDate: '₦30,000,000' } : {}),
    )
    const jobId = await stage(c, w.vg.id, rows)
    await c.sales.registerImport.check({ jobId })
    await c.sales.registerImport.commit({ jobId })
    const today = lagosTodayIso()
    const ctx = await contextFor(db, w.grace.user, w.org)
    const first = await listOverdue(ctx, listOverdueInput.parse({ pageSize: 100 }), today)
    expect(first.total).toBe(OVERDUE)
    // Promises today on a third of them (inserted in bulk, through the 0079 guard).
    const promised = first.items.slice(0, PROMISED).map((i) => i.subscriptionId)
    await db.execute(sql`insert into sales_calls (organization_id, entity_id, subscription_id,
        contact_id, outcome, promise_on, logged_by_user_id)
      select organization_id, entity_id, id, contact_id, 'promised_to_pay', ${today}::date,
        ${w.grace.user.id}::uuid
      from subscriptions where organization_id = ${w.org.id}
        and id in (${sql.join(
          promised.map((id) => sql`${id}::uuid`),
          sql`, `,
        )})`)
    await db.execute(sql`analyze`)

    const input = listOverdueInput.parse({})
    const big = listOverdueInput.parse({ pageSize: 100, sort: 'amount' })
    await explain('overdue-list', overdueListQuery(ctx, input, today))
    await explain('overdue-home', overdueHomeQuery(ctx, {}, today, true))

    const page = await listOverdue(ctx, input, today)
    const page100 = await listOverdue(ctx, big, today)
    const home = await salesHome(ctx, {}, today)
    expect(home.overdue.sales).toBe(OVERDUE)
    expect(home.queue.promises).toHaveLength(5)
    expect(home.queue.promisesMore).toBe(PROMISED - 5)
    const bytes = Buffer.byteLength(JSON.stringify(page))
    const bytes100 = Buffer.byteLength(JSON.stringify(page100))

    const list = await p95(() => listOverdue(ctx, input, today))
    const searched = await p95(() =>
      listOverdue(ctx, listOverdueInput.parse({ q: 'Register Buyer 1', bucket: '1-30' }), today),
    )
    const homeP95 = await p95(() => salesHome(ctx, {}, today))
    // A member limited to several projects (the scope's `in (…)` on every read).
    const others = await Promise.all(
      ['Phase 3', 'Phase 4', 'Phase 5'].map((name) =>
        createProject(db, w.org, { entityId: w.vg.entityId, name: `Victoria Gardens ${name}` }),
      ),
    )
    const limited = await createMember(db, w.org, {
      role: 'sales',
      name: 'Project-limited agent',
      projectIds: [w.vg.id, ...others.map((p) => p.id)],
    })
    const limitedCtx = await contextFor(db, limited.user, w.org)
    expect((await listOverdue(limitedCtx, input, today)).total).toBe(OVERDUE)
    const limitedList = await p95(() => listOverdue(limitedCtx, input, today))
    const limitedHome = await p95(() => salesHome(limitedCtx, {}, today))
    logger.info('overdue perf (2,000 active sales, 300 overdue)', {
      listP95: Math.round(list),
      searchedP95: Math.round(searched),
      homeP95: Math.round(homeP95),
      limitedListP95: Math.round(limitedList),
      limitedHomeP95: Math.round(limitedHome),
      pageBytes: bytes,
      page100Bytes: bytes100,
    })
    if (process.env.PERF_OUT) {
      writeFileSync(
        `${process.env.PERF_OUT}.numbers.json`,
        JSON.stringify({
          list,
          searched,
          home: homeP95,
          limitedList,
          limitedHome,
          bytes,
          bytes100,
        }),
      )
    }
    expect(list).toBeLessThan(BUDGET_MS)
    expect(searched).toBeLessThan(BUDGET_MS)
    expect(homeP95).toBeLessThan(BUDGET_MS)
    expect(limitedList).toBeLessThan(BUDGET_MS)
    expect(limitedHome).toBeLessThan(BUDGET_MS)
    expect(bytes).toBeLessThan(PAGE_BYTES)
  })
})
