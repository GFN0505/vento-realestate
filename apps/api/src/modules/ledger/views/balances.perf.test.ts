import { gzipSync } from 'node:zlib'
import { trialBalanceInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { Client } from 'pg'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { logger } from '@/lib/logger'
import { approvedJournalRequest } from '@/test/approved-request'
import { contextFor, createMember, startBooks } from '@/test/factories'
import { START } from '../ledger.test-world'
import { accountLines } from './account-ledger'
import { collectionAccountBalances, readCashTile } from './balances'
import { trialBalance } from './trial-balance'
import { rawViewsWorld } from './views.test-world'

// The account ledger, trial balance and bank balance budgets (Finance slice 4 plan §5, §9
// "Performance"): at 1,000,000 lines on Wema ··6789, any page (first, middle, last) within
// 200 ms at p95 and 50 KB; a page inside a 5,000-line day within 250 ms; the trial balance within
// 300 ms at 1,000,000 lines in the company and 900 ms at 3,000,000; bank balances within 50 ms
// and the overview's Cash within 30 ms at 200,000 lines on the bank account (and timed at
// 1,000,000). The planner must use index-only scans on the covering index
// (0098) for the sums. Committed and vacuumed, as production's append-only lines are (an
// uncommitted fill isn't all-visible, so it would visit the heap for every line). The rows stay
// in the test database until the next run drops its schema. Timed on demand:
// `PERF=1 TEST_LOG_LEVEL=info pnpm --filter @vento/api exec vitest run balances.perf`.

const RUNS = 20
const WEMA_LINES = 1_000_000
const BUSY_DAY = '2028-12-15'
const BUSY_LINES = 5_000
const ACCESS_LINES = 200_000

const p95 = (times: number[]) =>
  [...times].sort((a, b) => a - b)[Math.ceil(times.length * 0.95) - 1] ?? Number.POSITIVE_INFINITY

async function timed(fn: () => Promise<unknown>) {
  await fn()
  const times: number[] = []
  for (let i = 0; i < RUNS; i++) {
    const started = performance.now()
    await fn()
    times.push(performance.now() - started)
  }
  return p95(times)
}

const BATCH = 100_000

const OTHERS = ['1240', '1250', '1610', '1620', '1630', '1640', '1650', '2110', '2130', '3010']

/**
 * `n` two-line entries from number `first`, spread over two years from the books' start: line 1
 * on `account` (debit on even numbers), line 2 on one of `others` for the other side. Guards off
 * (they check each entry at commit; the reads don't depend on them). Test DB only.
 */
async function fill(
  q: { org: string; entity: string; account: string; others: string[] },
  first: number,
  n: number,
  day?: string,
) {
  const others = sql.raw(`array[${q.others.map((o) => `'${o}'::uuid`).join(', ')}]`)
  const date = day ? sql`${day}::date` : sql`date '2026-12-01' + ((g * 730) / ${n}::int)`
  // In batches of 100,000 entries, each its own transaction: no statement nears the timeout.
  for (let start = 0; start < n; start += BATCH) {
    const size = Math.min(BATCH, n - start)
    await batch(q, others, date, first + start, start, size)
  }
}

async function batch(
  q: { org: string; entity: string; account: string; others: string[] },
  others: ReturnType<typeof sql.raw>,
  date: ReturnType<typeof sql>,
  first: number,
  offset: number,
  size: number,
) {
  await db.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = replica`)
    await tx.execute(sql`set local statement_timeout = 0`)
    await tx.execute(sql`
      with e as (
        insert into journal_entries (organization_id, entity_id, number, entry_date, source_type,
          source_id, event, description, line_count, approval_request_id)
        select ${q.org}, ${q.entity}, ${first}::int + g - ${offset}::int, ${date},
          'manual_journal', uuidv7(), 'posted', 'Bulk entry ' || g, 2,
          ${await approvedJournalRequest(tx, q.org)}::uuid
        from generate_series(${offset}::int, ${offset + size - 1}::int) g
        returning id, number, entry_date
      )
      insert into journal_lines (organization_id, entity_id, entry_id, entry_date, position,
        account_id, debit, credit, currency, currency_amount)
      select ${q.org}, ${q.entity}, e.id, e.entry_date, p,
        case when p = 1 then ${q.account}::uuid
          else (${others})[1 + e.number % ${q.others.length}] end,
        case when (p = 1) = (e.number % 2 = 0) then (e.number % 997 + 1) * 100 else 0 end,
        case when (p = 1) = (e.number % 2 = 0) then 0 else (e.number % 997 + 1) * 100 end,
        'NGN',
        case when (p = 1) = (e.number % 2 = 0) then 1 else -1 end * (e.number % 997 + 1) * 100
      from e, generate_series(1, 2) p
    `)
  })
}

/** VACUUM can't run in a transaction or under the pool's 30 s statement timeout. */
async function vacuum() {
  const client = new Client({ connectionString: process.env.DATABASE_URL })
  await client.connect()
  try {
    await client.query('set statement_timeout = 0')
    await client.query('vacuum (analyze) journal_entries')
    await client.query('vacuum (analyze) journal_lines')
  } finally {
    await client.end()
  }
}

async function plan(query: ReturnType<typeof sql>) {
  const result = await db.execute<{ 'QUERY PLAN': unknown }>(sql`explain (format json) ${query}`)
  return JSON.stringify(result.rows[0]?.['QUERY PLAN'])
}

describe.skipIf(process.env.PERF !== '1')('balances at 1,000,000 lines on an account', () => {
  it('reads ledgers, trial balances and bank balances within budget', {
    timeout: 1_800_000,
  }, async () => {
    const w = await db.transaction((tx) => rawViewsWorld(tx))
    await db.transaction((tx) => startBooks(tx, w.org, w.parkview.id, { startOn: START }))
    const others: string[] = []
    for (const code of OTHERS) {
      const { rows } = await db.execute<{ id: string }>(sql`select id from ledger_accounts
        where organization_id = ${w.org.id} and code = ${code}`)
      others.push(rows[0]?.id ?? '')
    }
    const victoria = { org: w.org.id, entity: w.victoria.id, account: w.wemaChild, others }
    await fill(victoria, 1, WEMA_LINES)
    await fill(victoria, WEMA_LINES + 1, BUSY_LINES, BUSY_DAY)
    const [p1 = '', p2 = ''] = others
    // Parkview: 1,000,000 lines, 200,000 of them on Access ··4321 (a busy bank account).
    const { rows: access } = await db.execute<{ id: string }>(sql`select id from ledger_accounts
      where organization_id = ${w.org.id} and collection_account_id = ${w.access}`)
    const parkview = { org: w.org.id, entity: w.parkview.id, account: access[0]?.id ?? '' }
    await fill({ ...parkview, others: [p2] }, 1, ACCESS_LINES)
    await fill({ ...parkview, account: p1, others: [p2] }, ACCESS_LINES + 1, 500_000 - ACCESS_LINES)
    await vacuum()
    const ctx = await contextFor(db, w.org.owner, w.org)
    const kemi = await createMember(db, w.org, { role: 'finance', entityIds: [w.parkview.id] })
    const parkviewCtx = await contextFor(db, kemi.user, w.org)
    const since = { entityId: w.victoria.id, accountId: w.wemaChild, from: START, to: '2028-12-31' }
    const page = (n: number) => accountLines(ctx, { ...since, page: n, pageSize: 50 })
    const first = await page(1)
    const total = first.total
    expect(total).toBe(WEMA_LINES + BUSY_LINES)
    const lastPage = Math.ceil(total / 50)
    const busyPage = Math.floor(BUSY_LINES / 2 / 50)
    const tb = (entityId: string) =>
      trialBalance(ctx, trialBalanceInput.parse({ entityId, asAt: '2028-12-31' }))
    const sizes = [first, await page(Math.floor(lastPage / 2)), await page(lastPage)].map((p) => ({
      raw: Buffer.byteLength(JSON.stringify(p)),
      gzip: gzipSync(JSON.stringify(p)).byteLength,
    }))
    const ms = {
      first: await timed(() => page(1)),
      middle: await timed(() => page(Math.floor(lastPage / 2))),
      last: await timed(() => page(lastPage)),
      busyDay: await timed(() =>
        accountLines(ctx, { ...since, from: BUSY_DAY, to: BUSY_DAY, page: busyPage, pageSize: 50 }),
      ),
      tb1m: await timed(() => tb(w.parkview.id)),
      tb2m: await timed(() => tb(w.victoria.id)),
      balances: await timed(() => collectionAccountBalances(parkviewCtx, [w.access], '2028-12-31')),
      cash: await timed(() => readCashTile(parkviewCtx, { on: '2028-12-31' })),
      balances1m: await timed(() => collectionAccountBalances(ctx, [w.wema, w.gbp], '2028-12-31')),
      cash1m: await timed(() => readCashTile(ctx, { on: '2028-12-31' })),
    }
    // Up to 3,000,000 lines in Victoria: another 1,000,000 on its other accounts.
    await fill({ ...victoria, account: p1, others: [p2] }, WEMA_LINES + BUSY_LINES + 1, 500_000)
    await vacuum()
    const tb3m = await timed(() => tb(w.victoria.id))
    const lines = await db.execute<{ n: number }>(sql`select count(*)::int as n from journal_lines
      where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)
    const openingPlan = await plan(sql`select sum(l.debit - l.credit), sum(l.currency_amount)
      from journal_lines l where l.organization_id = ${w.org.id} and l.entity_id = ${w.victoria.id}
        and l.account_id = ${w.wemaChild} and l.entry_date < '2028-01-01'`)
    // This database holds little but this organization, so for the trial balance's pass over a
    // whole company a seq scan of the table can win here; in production a company is a sliver of
    // the table. What must hold is that the covering index serves it without the heap.
    const tbPlan = await db.transaction(async (tx) => {
      await tx.execute(sql`set local enable_seqscan = off`)
      const result = await tx.execute<{ 'QUERY PLAN': unknown }>(sql`explain (format json)
        select l.account_id, sum(l.debit - l.credit), sum(l.debit), sum(l.credit),
          sum(l.currency_amount) from journal_lines l
        where l.organization_id = ${w.org.id} and l.entity_id = ${w.parkview.id}
          and l.entry_date <= '2028-12-31' group by l.account_id`)
      return JSON.stringify(result.rows[0]?.['QUERY PLAN'])
    })
    logger.info('balances perf p95 ms', {
      ...Object.fromEntries(Object.entries(ms).map(([k, v]) => [k, Math.round(v)])),
      tb3m: Math.round(tb3m),
      victoriaLines: lines.rows[0]?.n,
      pageKb: sizes.map((s) => [Math.round(s.raw / 1024), Math.round(s.gzip / 1024)]),
    })
    expect(lines.rows[0]?.n).toBeGreaterThanOrEqual(3_000_000)
    expect(openingPlan).toContain('Index Only Scan')
    expect(openingPlan).toContain('journal_lines_account_date_idx')
    expect(tbPlan).toContain('Index Only Scan')
    expect(tbPlan).toContain('journal_lines_account_date_idx')
    for (const key of ['first', 'middle', 'last'] as const) expect(ms[key], key).toBeLessThan(200)
    expect(ms.busyDay, 'busyDay').toBeLessThan(250)
    expect(ms.tb1m, 'tb1m').toBeLessThan(300)
    expect(ms.tb2m, 'tb2m').toBeLessThan(900)
    expect(tb3m, 'tb3m').toBeLessThan(900)
    // The plan's budgets at 200,000 lines on the bank account. At 1,000,000 lines on one account
    // the sum alone passes them (every read sums its lines, by design): logged, and held to a
    // ceiling so a regression still fails. See the PR's open questions.
    expect(ms.balances, 'balances').toBeLessThan(50)
    expect(ms.cash, 'cash').toBeLessThan(30)
    expect(ms.balances1m, 'balances1m').toBeLessThan(300)
    expect(ms.cash1m, 'cash1m').toBeLessThan(350)
    for (const s of sizes) {
      expect(s.raw).toBeLessThan(50 * 1024)
      expect(s.gzip).toBeLessThan(50 * 1024)
    }
  })
})
