import { sql } from 'drizzle-orm'
import { Client } from 'pg'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { logger } from '@/lib/logger'
import { approvedJournalRequest } from '@/test/approved-request'
import { contextFor, createGoodsReceipt, createPurchaseOrder, createVendor } from '@/test/factories'
import { ledgerWorld } from '../../ledger.test-world'
import { postingWorld, START } from '../../posting.test-world'
import { closeChecklistOf } from '../checklist-read'
import { CLOSE_CHECKS } from './registry'

// The close checklist's budget (Finance slice 6 plan §5 "Budget", §12): p95 ≤ 400 ms for one
// company at 1,000,000 lines, default planner settings. Realistic records: 5,000 sales with ten
// receipts each, 250 of them ended with a refund, 3,000 deliveries posted to 2120 and 1420, each
// receipt and delivery with its own entry; the rest of the company's lines on its other accounts.
// Another company in the organization and a company in another organization post as many lines,
// interleaved row by row with the company's, so its lines are spread across the table as in
// production. Records are cloned from real template rows (the services' own shapes) with the
// guards off; the template receipts carry no allocations, so no sale has charges. Committed and
// vacuumed, as production's append-only lines are; the rows stay in the test database until the
// next run drops its schema. Timed on demand:
// `PERF=1 TEST_LOG_LEVEL=info pnpm --filter @vento/api exec vitest run checklist.perf`.

const RUNS = 20
const LINES = 1_000_000
const SALES = 5_000
const RECEIPTS_PER_SALE = 10
const REFUNDS = 250
const DELIVERIES = 3_000
const BATCH = 100_000
const THROUGH = '2026-12-31'
const FROM = '2026-12-01'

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

/** A copy of row `id` of `table` per row of `src`, with `set` (jsonb over `p`) replacing columns. */
const clone = (table: string, id: string, src: string, set: string) =>
  sql.raw(`insert into ${table}
    select (jsonb_populate_record(null::${table}, to_jsonb(t) || ${set})).*
    from ${table} t, ${src} p where t.id = '${id}'`)

type Ids = { org: string; entity: string }
type Accounts = { bank: string; held: string; wip: string; grni: string; others: string[] }

/** The records: sales, receipts, endings and refunds, deliveries, from the templates. */
async function records(q: Ids, t: Record<string, string>) {
  await db.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = replica`)
    await tx.execute(sql`set local statement_timeout = 0`)
    await tx.execute(
      sql.raw(`create temp table perf_sales on commit drop as
      select g, uuidv7() as unit_id, uuidv7() as sub_id, uuidv7() as ending_id
      from generate_series(1, ${SALES}) g`),
    )
    await tx.execute(
      clone(
        'units',
        t.unit ?? '',
        'perf_sales',
        `jsonb_build_object('id', p.unit_id,
        'number', 'PERF-' || p.g)`,
      ),
    )
    await tx.execute(
      clone(
        'subscriptions',
        t.sub ?? '',
        'perf_sales',
        `jsonb_build_object('id', p.sub_id,
        'unit_id', p.unit_id, 'number', 100000 + p.g)`,
      ),
    )
    await tx.execute(
      sql.raw(`create temp table perf_receipts on commit drop as
      select s.g, r.k, s.sub_id, uuidv7() as id, row_number() over () as n,
        date '${FROM}' + ((s.g + r.k) % 26) as received_on
      from perf_sales s, generate_series(1, ${RECEIPTS_PER_SALE}) r(k)`),
    )
    await tx.execute(
      clone(
        'receipts',
        t.receipt ?? '',
        'perf_receipts',
        `jsonb_build_object('id', p.id,
        'subscription_id', p.sub_id, 'number', 1000000 + p.n, 'request_key', null,
        'received_on', p.received_on, 'reference', 'PERF-' || p.g || '-' || p.k)`,
      ),
    )
    const ended = `(select * from perf_sales where g <= ${REFUNDS})`
    await tx.execute(
      clone(
        'subscription_endings',
        t.ending ?? '',
        ended,
        `jsonb_build_object(
        'id', p.ending_id, 'subscription_id', p.sub_id)`,
      ),
    )
    await tx.execute(
      clone(
        'refunds',
        t.refund ?? '',
        ended,
        `jsonb_build_object('id', uuidv7(),
        'subscription_id', p.sub_id, 'ending_id', p.ending_id)`,
      ),
    )
    await tx.execute(
      sql.raw(`create temp table perf_grns on commit drop as
      select g, uuidv7() as id, date '${FROM}' + (g % 26) as received_on
      from generate_series(1, ${DELIVERIES}) g`),
    )
    await tx.execute(
      clone(
        'goods_receipts',
        t.grn ?? '',
        'perf_grns',
        `jsonb_build_object('id', p.id,
        'reference', 'GRN-' || (100000 + p.g), 'client_id', uuidv7(), 'received_on', p.received_on)`,
      ),
    )
    await tx.execute(
      sql.raw(`insert into goods_receipt_lines
        select (jsonb_populate_record(null::goods_receipt_lines, to_jsonb(t)
          || jsonb_build_object('id', uuidv7(), 'receipt_id', p.id))).*
        from goods_receipt_lines t, perf_grns p where t.receipt_id = '${t.grn}'`),
    )
    void q
  })
}

/** Each cloned receipt's entry (Dr bank, Cr 2200 for its sale) and each delivery's. */
async function sourceEntries(q: Ids, a: Accounts, firstNumber: number) {
  await db.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = replica`)
    await tx.execute(sql`set local statement_timeout = 0`)
    await tx.execute(sql`
      with r as (
        select r.id, r.received_on, r.amount_ngn, r.subscription_id, r.contact_id, s.project_id,
          row_number() over (order by r.id) as n
        from receipts r join subscriptions s on s.organization_id = r.organization_id
          and s.id = r.subscription_id
        where r.organization_id = ${q.org} and r.entity_id = ${q.entity} and r.number > 1000000
      ), e as (
        insert into journal_entries (organization_id, entity_id, number, entry_date, source_type,
          source_id, event, description, line_count)
        select ${q.org}, ${q.entity}, ${firstNumber}::int + r.n, r.received_on, 'receipt', r.id,
          'recorded', 'Receipt', 2 from r
        returning id, source_id
      )
      insert into journal_lines (organization_id, entity_id, entry_id, entry_date, position,
        account_id, debit, credit, currency, currency_amount, subscription_id, contact_id,
        project_id)
      select ${q.org}, ${q.entity}, e.id, r.received_on, p,
        case when p = 1 then ${a.bank}::uuid else ${a.held}::uuid end,
        case when p = 1 then r.amount_ngn else 0 end, case when p = 2 then r.amount_ngn else 0 end,
        'NGN', case when p = 1 then r.amount_ngn else -r.amount_ngn end,
        case when p = 2 then r.subscription_id end, case when p = 2 then r.contact_id end,
        case when p = 2 then r.project_id end
      from e join r on r.id = e.source_id, generate_series(1, 2) p`)
    await tx.execute(sql`
      with g as (
        select g.id, g.received_on, g.vendor_id, g.project_id,
          (select sum(l.value) from goods_receipt_lines l
            where l.organization_id = g.organization_id and l.receipt_id = g.id) as value,
          row_number() over (order by g.id) as n
        from goods_receipts g
        where g.organization_id = ${q.org} and g.entity_id = ${q.entity}
          and g.reference like 'GRN-1_____'
      ), e as (
        insert into journal_entries (organization_id, entity_id, number, entry_date, source_type,
          source_id, event, description, line_count)
        select ${q.org}, ${q.entity}, ${firstNumber + 1_000_000}::int + g.n, g.received_on, 'grn',
          g.id, 'received', 'Goods received', 2 from g
        returning id, source_id
      ), links as (
        insert into posting_links (organization_id, entity_id, source_type, source_id, event,
          outcome, entry_id)
        select ${q.org}, ${q.entity}, 'grn', e.source_id, 'received', 'posted', e.id from e
      )
      insert into journal_lines (organization_id, entity_id, entry_id, entry_date, position,
        account_id, debit, credit, currency, currency_amount, contact_id, project_id)
      select ${q.org}, ${q.entity}, e.id, g.received_on, p,
        case when p = 1 then ${a.wip}::uuid else ${a.grni}::uuid end,
        case when p = 1 then g.value else 0 end, case when p = 2 then g.value else 0 end,
        'NGN', case when p = 1 then g.value else -g.value end,
        case when p = 2 then g.vendor_id end, g.project_id
      from e join g on g.id = e.source_id, generate_series(1, 2) p`)
  })
}

type Filler = { org: string; entity: string; others: string[] }

/**
 * Two-line entries interleaved row by row: even numbers in the company, the rest split between
 * the organization's other company and the other organization's.
 */
async function filler(companies: [Filler, Filler, Filler], entries: number, first: number) {
  for (let offset = 0; offset < entries; offset += BATCH) {
    const size = Math.min(BATCH, entries - offset)
    await db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`set local statement_timeout = 0`)
      const pick = (field: 'org' | 'entity') =>
        sql.raw(`case when g % 2 = 0 then '${companies[0][field]}'::uuid
          when g % 4 = 1 then '${companies[1][field]}'::uuid
          else '${companies[2][field]}'::uuid end`)
      const arr = (c: Filler) => `array[${c.others.map((o) => `'${o}'::uuid`).join(', ')}]`
      const account =
        sql.raw(`case when e.g % 2 = 0 then (${arr(companies[0])})[1 + e.g % ${companies[0].others.length}]
          when e.g % 4 = 1 then (${arr(companies[1])})[1 + e.g % ${companies[1].others.length}]
          else (${arr(companies[2])})[1 + e.g % ${companies[2].others.length}] end`)
      const other =
        sql.raw(`case when e.g % 2 = 0 then (${arr(companies[0])})[1 + (e.g + 1) % ${companies[0].others.length}]
          when e.g % 4 = 1 then (${arr(companies[1])})[1 + (e.g + 1) % ${companies[1].others.length}]
          else (${arr(companies[2])})[1 + (e.g + 1) % ${companies[2].others.length}] end`)
      const requests =
        sql.raw(`case when g % 4 = 3 then '${await approvedJournalRequest(tx, companies[2].org)}'::uuid
          else '${await approvedJournalRequest(tx, companies[0].org)}'::uuid end`)
      await tx.execute(sql`
        with e as (
          insert into journal_entries (organization_id, entity_id, number, entry_date,
            source_type, source_id, event, description, line_count, approval_request_id)
          select ${pick('org')}, ${pick('entity')}, ${first}::int + g, ${FROM}::date + (g % 27),
            'manual_journal', uuidv7(), 'posted', 'Bulk entry ' || g, 2, ${requests}
          from generate_series(${offset}::int, ${offset + size - 1}::int) g
          returning id, organization_id, entity_id, entry_date, number - ${first}::int as g
        )
        insert into journal_lines (organization_id, entity_id, entry_id, entry_date, position,
          account_id, debit, credit, currency, currency_amount)
        select e.organization_id, e.entity_id, e.id, e.entry_date, p,
          case when p = 1 then ${account} else ${other} end,
          case when p = 1 then (e.g % 997 + 1) * 100 else 0 end,
          case when p = 2 then (e.g % 997 + 1) * 100 else 0 end,
          'NGN', case when p = 1 then 1 else -1 end * (e.g % 997 + 1) * 100
        from e, generate_series(1, 2) p
      `)
    })
  }
}

async function vacuum() {
  const client = new Client({ connectionString: process.env.DATABASE_URL })
  await client.connect()
  try {
    await client.query('set statement_timeout = 0')
    for (const t of [
      'journal_entries',
      'journal_lines',
      'receipts',
      'subscriptions',
      'refunds',
      'subscription_endings',
      'goods_receipts',
      'goods_receipt_lines',
      'posting_links',
      'units',
    ]) {
      await client.query(`vacuum (analyze) ${t}`)
    }
  } finally {
    await client.end()
  }
}

async function accountsOf(org: string, codes: readonly string[]) {
  const out: string[] = []
  for (const code of codes) {
    const { rows } = await db.execute<{ id: string }>(sql`select id from ledger_accounts
      where organization_id = ${org} and code = ${code}`)
    if (rows[0]) out.push(rows[0].id)
  }
  return out
}

const OTHERS = ['1240', '1250', '1610', '1620', '1630', '1640', '1650', '2110', '2130', '3010']

describe.skipIf(process.env.PERF !== '1')('the close checklist at 1,000,000 lines', () => {
  it('works out every item for one company within 400 ms at p95', {
    timeout: 3_600_000,
  }, async () => {
    // Templates through the services: a sale with a receipt, a sale ended with a refund, a
    // delivery on an approved PO.
    const t = await db.transaction(async (tx) => {
      const w = await postingWorld(tx)
      const sale = await w.paidSale('A-02')
      const refunded = await w.paidSale('A-03')
      const { refundId, endingId } = await w.endWithRefund(refunded, 'cancelled')
      const vendor = await createVendor(tx, w.org, { name: 'BUA Distributors Ltd' })
      const po = await createPurchaseOrder(tx, w.org, w.vg, vendor, {
        status: 'approved',
        lines: [{ phase: 'substructure', quantity: '2000', rate: '9800' }],
      })
      const grn = await createGoodsReceipt(tx, w.org, po, { lines: [{ accepted: '10' }] })
      const one = async (q: ReturnType<typeof sql>) =>
        (await tx.execute<{ id: string }>(q)).rows[0]?.id ?? ''
      return {
        w: { org: w.org, victoria: w.victoria, parkview: w.parkview },
        unit: await one(sql`select unit_id as id from subscriptions where id = ${sale}`),
        sub: sale,
        receipt: await one(sql`select id from receipts where subscription_id = ${sale} limit 1`),
        ending: endingId,
        refund: refundId,
        grn: grn.id,
      }
    })
    const { w, ...templates } = t
    const other = await db.transaction((tx) => ledgerWorld(tx))
    const q = { org: w.org.id, entity: w.victoria.id }
    const [bank = '', held = '', wip = '', grni = ''] = await accountsOf(w.org.id, [
      '1240',
      '2200',
      '1420',
      '2120',
    ])
    const others = await accountsOf(w.org.id, OTHERS)
    await records(q, templates)
    const sources = SALES * RECEIPTS_PER_SALE * 2 + DELIVERIES * 2
    // Filler interleaved: half its entries in the company, so 2 lines per company entry.
    const fillerEntries = LINES - sources
    const companies: [Filler, Filler, Filler] = [
      { ...q, others },
      { org: w.org.id, entity: w.parkview.id, others },
      {
        org: other.org.id,
        entity: other.victoria.id,
        others: await accountsOf(other.org.id, OTHERS),
      },
    ]
    // Source entries land between filler batches, not in one run of pages.
    await filler(companies, fillerEntries / 2, 10_000_000)
    await sourceEntries(q, { bank, held, wip, grni, others }, 20_000_000)
    await filler(companies, fillerEntries / 2, 10_000_000 + fillerEntries / 2)
    await vacuum()
    const lines = await db.execute<{ n: number }>(sql`select count(*)::int as n from journal_lines
      where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)
    const ctx = await contextFor(db, w.org.owner, w.org)
    const run = () => closeChecklistOf(ctx, { entityId: w.victoria.id, through: THROUGH })
    const list = await run()
    expect(list.total).toBe(8)
    const ms = await timed(run)
    const scope = {
      organizationId: w.org.id,
      entityId: w.victoria.id,
      companyName: w.victoria.name,
      span: list.span,
      startOn: START,
      viewer: ctx.member,
    }
    const each: Record<string, number> = {}
    for (const c of CLOSE_CHECKS) {
      each[c.key] = Math.round(await timed(() => c.run(db, { ...scope })))
    }
    const plan = await db.execute<{ 'QUERY PLAN': string }>(sql`explain (analyze, buffers)
      select l.subscription_id, sum(l.credit) - sum(l.debit) from journal_lines l
      where l.organization_id = ${w.org.id} and l.entity_id = ${w.victoria.id}
        and l.account_id = ${held} and l.entry_date <= ${THROUGH} group by 1`)
    logger.info('close checklist perf p95 ms', {
      checklist: Math.round(ms),
      lines: lines.rows[0]?.n,
      open: list.open,
      each,
      // A note, not an assertion: how the per-sale sum on 2200 is read at this size.
      plan: plan.rows.map((r) => r['QUERY PLAN']).join('\n'),
    })
    expect(lines.rows[0]?.n).toBeGreaterThanOrEqual(LINES)
    expect(ms).toBeLessThan(400)
  })
})
