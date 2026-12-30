import { paystackCompaniesInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { logger } from '@/lib/logger'
import { bankAccount } from '@/modules/ledger/ledger.test-world'
import { withRollback } from '@/test/db'
import { createEntity } from '@/test/factories'
import { connected, paystackWorld, prepareAs, testKey, WEB_ORIGIN } from './paystack.test-world'
import { paystackCompanies } from './read'

// Finance slice 11 plan §5 "Performance": `paystack.companies` within 100 ms at p95 for 20
// companies and 200,000 stored events (virtual accounts arrive in PR 3), and `prepare` within
// Paystack's time plus 100 ms (the scripted gateway answers at once).

const RUNS = 20
const COMPANIES = 20
const EVENTS = 200_000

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

// Timed suites run alone (`PERF=1`), as the other perf suites do: in the parallel API run they
// measure the queue behind every other file, not this code.
describe.skipIf(process.env.PERF !== '1')(
  'Paystack at 20 companies and 200,000 events',
  {
    timeout: 180_000,
  },
  () => {
    it('reads the cards within 100 ms and tests a key within 100 ms at p95', () =>
      withRollback(async (tx) => {
        const w = await paystackWorld(tx)
        await connected(w)
        await connected(w, { key: testKey('Park'), entityId: w.parkview.id, account: w.access })
        for (let i = 3; i <= COMPANIES; i++) {
          const company = await createEntity(tx, w.org, {
            name: `SPV ${String(i).padStart(2, '0')} Ltd`,
          })
          const account = await bankAccount(tx, w.org, company.id, {
            bankName: 'Wema Bank',
            number: String(1_000_000_000 + i),
          })
          await connected(w, { key: testKey(`Co${i}`), entityId: company.id, account })
        }
        await tx.execute(sql`
        insert into provider_events (organization_id, entity_id, connection_id, account_ref,
          provider, event, reference, mode, payload, received_at)
        select c.organization_id, c.entity_id, c.id, c.account_ref, 'paystack', 'charge.success',
          'REF-' || g, 'test', '{"event":"charge.success"}'::jsonb,
          now() - make_interval(secs => g)
        from generate_series(1, ${EVENTS}) g
        join lateral (
          select * from paystack_connections
          where organization_id = ${w.org.id} and status = 'live'
          order by id offset (g % ${COMPANIES}) limit 1
        ) c on true`)
        await tx.execute(sql`analyze provider_events`)
        await tx.execute(sql`analyze paystack_connections`)
        const input = paystackCompaniesInput.parse({})
        const read = () => paystackCompanies(w.ctx.aisha, input, { webOrigin: WEB_ORIGIN })
        const page = await read()
        expect(page.total).toBe(COMPANIES)
        expect(page.items.every((c) => c.connection?.lastEventAt)).toBe(true)
        const cards = p95(await timesOf(read))
        const prepare = p95(
          await timesOf(() => prepareAs(w.ctx.aisha, w, { key: testKey('Perf') })),
        )
        logger.info('paystack perf', { cards, prepare })
        expect(cards).toBeLessThan(100)
        expect(prepare).toBeLessThan(100)
      }))
  },
)
