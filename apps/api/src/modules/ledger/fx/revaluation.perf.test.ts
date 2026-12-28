import { postRevaluationInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { Client } from 'pg'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { logger } from '@/lib/logger'
import { approvedJournalRequest } from '@/test/approved-request'
import { contextFor } from '@/test/factories'
import { finishCatchUp } from '../close/close.test-world'
import { rawViewsWorld } from '../views/views.test-world'
import { addRateRow } from './fx.test-world'
import { postRevaluation } from './post-run'
import { previewRevaluation } from './preview'
import { unitsQuery } from './units'

// Revaluation's budgets (Finance slice 7 plan §9 "Performance"): at 1,000,000 GBP lines on Wema
// GBP, the preview within 200 ms at p95 and the post within 400 ms, the units read served by the
// covering index (0098) without a sequential scan of the lines. Committed and vacuumed, as
// production's append-only lines are. Timed on demand:
// `PERF=1 TEST_LOG_LEVEL=info pnpm --filter @vento/api exec vitest run revaluation.perf`.

const RUNS = 20
const LINES = 1_000_000
const BATCH = 100_000
const ON = '2026-12-31'
const OTHERS = ['1240', '1250', '1610', '2110', '3010']
const BUDGET = { preview: 200, post: 400 }
const PAYABLE_LINES = 100_000
const SLACK = 1.5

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

type Fill = {
  org: string
  entity: string
  account: string
  bank: string | null
  sale: string | null
  others: string[]
}

/**
 * `size` two-line entries from `offset`, dated in December 2026 after the start: line 1 £1–£997 on
 * Wema GBP at ₦1,900–₦1,999 (debit on even numbers), line 2 its naira on an NGN account. Guards off
 * (they check each entry at commit; the reads don't depend on them). Test DB only.
 */
async function batch(q: Fill, offset: number, size: number) {
  const others = sql.raw(`array[${q.others.map((o) => `'${o}'::uuid`).join(', ')}]`)
  await db.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = replica`)
    await tx.execute(sql`set local statement_timeout = 0`)
    await tx.execute(sql`
      with e as (
        insert into journal_entries (organization_id, entity_id, number, entry_date, source_type,
          source_id, event, description, line_count, approval_request_id)
        select ${q.org}, ${q.entity}, g + 1, date '2026-12-01' + (g % 30), 'manual_journal',
          uuidv7(), 'posted', 'Bulk entry ' || g, 2, ${await approvedJournalRequest(tx, q.org)}::uuid
        from generate_series(${offset}::int, ${offset + size - 1}::int) g
        returning id, number, entry_date
      ), v as (
        select e.*, (e.number % 997 + 1)::numeric as gbp, (1900 + e.number % 100)::numeric as rate,
          e.number % 2 = 0 as up from e
      )
      insert into journal_lines (organization_id, entity_id, entry_id, entry_date, position,
        account_id, debit, credit, currency, currency_amount, fx_rate, fx_rate_source, fx_rate_date,
        collection_account_id, subscription_id)
      select ${q.org}, ${q.entity}, v.id, v.entry_date, p,
        case when p = 1 then ${q.account}::uuid else (${others})[1 + v.number % ${q.others.length}] end,
        case when (p = 1) = v.up then v.gbp * v.rate else 0 end,
        case when (p = 1) = v.up then 0 else v.gbp * v.rate end,
        case when p = 1 then 'GBP' else 'NGN' end,
        case when p = 1 then (case when v.up then 1 else -1 end) * v.gbp
          else (case when v.up then -1 else 1 end) * v.gbp * v.rate end,
        case when p = 1 then v.rate end,
        case when p = 1 then 'cbn_official'::fx_rate_source end,
        case when p = 1 then v.entry_date end,
        case when p = 1 then ${q.bank}::uuid end,
        case when p = 1 then ${q.sale}::uuid end
      from v, generate_series(1, 2) p
    `)
  })
}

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

type PlanNode = {
  'Node Type'?: string
  'Relation Name'?: string
  'Index Name'?: string
  Plans?: PlanNode[]
  Plan?: PlanNode
}

/** Every scan in an EXPLAIN (FORMAT JSON) plan: its node type, table and index. */
function scansOf(plan: unknown): { type: string; relation: string; index: string }[] {
  const out: { type: string; relation: string; index: string }[] = []
  const walk = (n: PlanNode | undefined) => {
    if (!n) return
    if (n['Relation Name'] || n['Index Name']) {
      out.push({
        type: n['Node Type'] ?? '',
        relation: n['Relation Name'] ?? '',
        index: n['Index Name'] ?? '',
      })
    }
    walk(n.Plan)
    for (const c of n.Plans ?? []) walk(c)
  }
  for (const root of Array.isArray(plan) ? (plan as PlanNode[]) : []) walk(root)
  return out
}

describe.skipIf(process.env.PERF !== '1')('revaluation at 1,000,000 lines', () => {
  it('previews and posts within budget', { timeout: 1_800_000 }, async () => {
    const w = await db.transaction(async (tx) => {
      const world = await rawViewsWorld(tx)
      await finishCatchUp(tx, world.org.id, world.victoria.id)
      return world
    })
    const others: string[] = []
    for (const code of OTHERS) {
      const { rows } = await db.execute<{ id: string }>(sql`select id from ledger_accounts
        where organization_id = ${w.org.id} and code = ${code}`)
      others.push(rows[0]?.id ?? '')
    }
    const q = {
      org: w.org.id,
      entity: w.victoria.id,
      account: w.gbpChild,
      bank: w.gbp,
      sale: null,
      others,
    }
    for (let start = 0; start < LINES / 2; start += BATCH) {
      await batch(q, start, Math.min(BATCH, LINES / 2 - start))
    }
    // The bulk entries took numbers 1..n directly: move the company's counter past them.
    await db.execute(sql`insert into entity_record_counters (organization_id, entity_id, kind,
        last_value) values (${w.org.id}, ${w.victoria.id}, 'journal_entry', ${LINES / 2})
      on conflict (organization_id, entity_id, kind) do update set last_value = ${LINES / 2}`)
    await vacuum()
    await db.transaction((tx) => addRateRow(tx, w.org, { date: ON, rate: '2011', currency: 'GBP' }))
    const ctx = await contextFor(db, w.org.owner, w.org)
    const input = { entityId: w.victoria.id, on: ON, rates: [] }
    const preview = () => previewRevaluation(ctx, input, ON)
    const seen = await preview()
    expect(seen).toMatchObject({ blocked: null, changed: 1 })
    const previewMs = await timed(preview)
    const started = performance.now()
    const posted = await postRevaluation(
      ctx,
      postRevaluationInput.parse({ ...input, digest: seen.digest }),
      ON,
    )
    const postMs = performance.now() - started
    expect(posted.run.changed).toBe(1)
    const explained = await db.execute<{ 'QUERY PLAN': unknown }>(
      sql`explain (format json) ${unitsQuery(w.org.id, w.victoria.id, ON)}`,
    )
    const scans = scansOf(explained.rows[0]?.['QUERY PLAN'])
    logger.info('revaluation perf ms', {
      preview: Math.round(previewMs),
      post: Math.round(postMs),
      budget: BUDGET,
      scans,
    })
    // The lines are read by account and date through 0098's index, never by scanning the table;
    // the bank branch reads the index alone (2220's branch also reads currency and sale).
    expect(scans.filter((n) => n.relation === 'journal_lines' && n.type === 'Seq Scan')).toEqual([])
    expect(
      scans.some(
        (n) => n.type === 'Index Only Scan' && n.index === 'journal_lines_account_date_idx',
      ),
    ).toBe(true)
    // Plan §12: 100,000 GBP lines on 2220 (one sale's refunds payable), read from the rows.
    const payable = await db.execute<{ id: string }>(sql`select id from ledger_accounts
      where organization_id = ${w.org.id} and code = '2220'`)
    const sale = await db.execute<{ id: string }>(sql`select id from subscriptions
      where organization_id = ${w.org.id} and entity_id = ${w.victoria.id} limit 1`)
    const busy = {
      ...q,
      account: payable.rows[0]?.id ?? '',
      bank: null,
      sale: sale.rows[0]?.id ?? null,
    }
    // Numbers after the run's entry.
    await batch(busy, LINES / 2 + 10, PAYABLE_LINES)
    await db.execute(sql`update entity_record_counters set last_value = ${LINES / 2 + 10 + PAYABLE_LINES}
      where organization_id = ${w.org.id} and entity_id = ${w.victoria.id} and kind = 'journal_entry'`)
    await vacuum()
    const busyMs = await timed(preview)
    logger.info('revaluation perf ms, 100,000 lines on 2220', { preview: Math.round(busyMs) })
    // Budgets 200 ms (preview p95) and 400 ms (post); a shared laptop's noise is ±50%, so this
    // fails only when clearly over, and the log line carries the numbers for plan §12.
    expect(previewMs).toBeLessThan(BUDGET.preview * SLACK)
    expect(postMs).toBeLessThan(BUDGET.post * SLACK)
  })
})
