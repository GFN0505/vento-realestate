import { paystackCompaniesInput, virtualAccountsInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { logger } from '@/lib/logger'
import { paymentInstructions } from '@/modules/payments/payment-instructions'
import { withRollback } from '@/test/db'
import { WEB_ORIGIN } from '../paystack.test-world'
import { paystackCompanies } from '../read'
import { listVirtualAccounts } from './list'
import { seedNeeded } from './needed'
import { vaWorld } from './virtual-accounts.test-world'

// Finance slice 11 plan §5 "Performance", PR 3's rows: at 60,000 sales and 20,000 buyers, 15,000
// with their own account and 2,000 of those failed, 5,000 still needing one:
// - `seedNeeded` within 150 ms (the steady minute: nothing new; the first, inserting 5,000, logged);
// - `paystack.virtualAccounts` (failed filter) and `paystack.companies` within 100 ms at p95;
// - `paymentInstructions` with a virtual account within 5 ms of the same read without one;
// - a runner batch of 25 against the fake within 1 s (the fake answers at once: that's DB time).
// The world is cloned in SQL from one real sale (replica role: row guards off for the copy).

const RUNS = 20
const BUYERS = 20_000
/** Three sales a buyer: 59,997 copies and the one real sale. */
const SALES_PER_BUYER = 3
const WITH_ACCOUNT = 15_000
const FAILED = 2_000

async function timesOf(run: () => Promise<unknown>): Promise<number[]> {
  const times: number[] = []
  for (let i = 0; i < RUNS; i++) {
    const started = performance.now()
    await run()
    times.push(performance.now() - started)
  }
  return times.sort((a, b) => a - b)
}
const p95 = (times: readonly number[]) =>
  times[Math.ceil(RUNS * 0.95) - 1] ?? Number.POSITIVE_INFINITY

/** A table's columns other than generated ones, for a copy. */
async function writableColumns(
  tx: Parameters<Parameters<typeof withRollback>[0]>[0],
  table: string,
) {
  const result = await tx.execute<{ column_name: string }>(sql`
    select column_name from information_schema.columns
    where table_schema = 'public' and table_name = ${table} and is_generated = 'NEVER'
    order by ordinal_position`)
  return result.rows.map((r) => `"${r.column_name}"`).join(', ')
}
const prefixed = (cols: string, alias: string) =>
  cols
    .split(', ')
    .map((c) => `${alias}.${c}`)
    .join(', ')

describe.skipIf(process.env.PERF !== '1')(
  'virtual accounts at 60,000 sales and 20,000 buyers',
  { timeout: 600_000 },
  () => {
    it('seeds, lists, counts, prints and runs within budget', () =>
      withRollback(async (tx) => {
        const w = await vaWorld(tx)
        const sale = await w.sell('A-02', w.adaeze.id)
        const connectionId = await w.connect()
        await tx.execute(sql`set local session_replication_role = replica`)
        // Each copy builds its record in a lateral join: `(f(x)).*` would call f once per column.
        const contactCols = await writableColumns(tx, 'contacts')
        await tx.execute(sql`
          insert into contacts (${sql.raw(contactCols)})
          select ${sql.raw(prefixed(contactCols, 'r'))}
          from contacts c
          cross join generate_series(1, ${BUYERS - 1}) g
          cross join lateral jsonb_populate_record(null::contacts, to_jsonb(c) || jsonb_build_object(
            'id', uuidv7(), 'name', 'Buyer Number' || g,
            'email', 'perf.' || g || '@example.com')) r
          where c.id = ${w.adaeze.id}`)
        await tx.execute(sql`
          create temp table perf_buyers on commit drop as
          select id, row_number() over (order by id) as n from contacts
          where organization_id = ${w.org.id} and email like 'perf.%'`)
        await tx.execute(sql`create unique index on perf_buyers (n)`)
        await tx.execute(sql`analyze perf_buyers`)
        const saleCols = await writableColumns(tx, 'subscriptions')
        await tx.execute(sql`
          insert into subscriptions (${sql.raw(saleCols)})
          select ${sql.raw(prefixed(saleCols, 'r'))}
          from subscriptions s
          cross join perf_buyers b
          cross join generate_series(0, ${SALES_PER_BUYER - 1}) k
          cross join lateral jsonb_populate_record(null::subscriptions, to_jsonb(s) || jsonb_build_object(
            'id', uuidv7(), 'contact_id', b.id, 'unit_id', gen_random_uuid(),
            'number', 100000 + b.n * 3 + k)) r
          where s.id = ${sale}`)
        await tx.execute(sql`
          insert into virtual_accounts (organization_id, entity_id, contact_id, connection_id,
            status, paystack_customer_code, paystack_account_id, bank_name, account_name,
            account_number, assigned_at, failure)
          select ${w.org.id}, ${w.victoria.id}, b.id, ${connectionId},
            (case when b.n <= ${FAILED} then 'failed' else 'active' end)::virtual_account_status,
            'CUS_' || b.n, b.n::text, 'Test Bank', 'VENTO/BUYER',
            lpad((9900000000 + b.n)::text, 10, '0'), now(),
            (case when b.n <= ${FAILED} then 'provider_refused' end)::virtual_account_failure
          from perf_buyers b where b.n <= ${WITH_ACCOUNT}`)
        await tx.execute(sql`set local session_replication_role = origin`)
        for (const t of ['contacts', 'subscriptions', 'virtual_accounts']) {
          await tx.execute(sql.raw(`analyze ${t}`))
        }

        let started = performance.now()
        const first = await seedNeeded(tx, w.org.id)
        const firstMs = performance.now() - started
        expect(first.inserted).toBe(BUYERS - WITH_ACCOUNT)
        const seed = p95(await timesOf(() => seedNeeded(tx, w.org.id)))

        const failed = virtualAccountsInput.parse({ entityId: w.victoria.id, status: 'failed' })
        const list = p95(await timesOf(() => listVirtualAccounts(w.ctx.tunde, failed)))
        const cardsInput = paystackCompaniesInput.parse({})
        const cards = p95(
          await timesOf(() =>
            paystackCompanies(w.ctx.tunde, cardsInput, { webOrigin: WEB_ORIGIN }),
          ),
        )
        const own = await tx.execute<{ contact_id: string }>(sql`
          select contact_id from virtual_accounts
          where organization_id = ${w.org.id} and status = 'active' limit 1`)
        const sub = { entityId: w.victoria.id, currency: 'NGN', number: 'SUB-1' }
        // A request's context, with its availability (as letters and statements are made).
        const ctx = w.ctx.tunde
        const banksOnly = p95(await timesOf(() => paymentInstructions(tx, ctx, sub)))
        const withOwn = p95(
          await timesOf(() =>
            paymentInstructions(tx, ctx, { ...sub, contactId: own.rows[0]?.contact_id }),
          ),
        )

        // A batch of 25 of the 5,000 pending, against the fake.
        started = performance.now()
        const run = await w.run({ batch: 25, maxRows: 25 })
        const batchMs = performance.now() - started
        expect(run.assigned).toBe(25)

        logger.info('virtual accounts perf', {
          firstMs,
          seed,
          list,
          cards,
          banksOnly,
          withOwn,
          batchMs,
        })
        expect(seed).toBeLessThan(150)
        expect(list).toBeLessThan(100)
        expect(cards).toBeLessThan(100)
        expect(withOwn - banksOnly).toBeLessThan(5)
        expect(batchMs).toBeLessThan(1_000)
      }))
  },
)
