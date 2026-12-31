import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { processDueEvents } from './events'
import { moneyWorld } from './money.test-world'
import { payWorld } from './pay.test-world'
import { listUnmatched } from './read-unmatched'
import { settleReference } from './settle'

// Finance slice 12's budgets (plan §5 "Performance"): settleReference's database time for two
// sales, `paystack.unmatched` at p95 over a full queue, and a sweep batch of 100 events against a
// gateway that answers at once. Measured in every run; the budgets are asserted alone (`PERF=1`),
// as the other perf suites do, since the parallel run measures the queue behind every file.

const T = { timeout: 300_000 }
const PERF = process.env.PERF === '1'

const p95 = (times: number[]) =>
  [...times].sort((a, b) => a - b)[Math.floor(times.length * 0.95)] ?? 0

describe('Paystack money performance', T, () => {
  it('settles a transfer over two sales within 150 ms of database time', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      await w.sell('A-03', w.adaeze.id)
      const times: number[] = []
      for (let i = 0; i < 10; i++) {
        const v = w.transfer('1000000.00')
        const started = performance.now()
        const s = await settleReference(w.deps(w.answerBy(v)), {
          ...w.lineage,
          reference: v.reference,
        })
        times.push(performance.now() - started)
        expect(s.kind).toBe('receipted')
      }
      if (PERF) expect(p95(times)).toBeLessThan(150)
    }))

  it('lists 5,000 open rows of 50,000 transactions at p95 under 100 ms', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      // 50,000 transactions, 5,000 of them queued, straight in (the guards allow inserts).
      await tx.execute(sql`
        insert into paystack_transactions (organization_id, entity_id, connection_id, account_ref,
          mode, reference, channel, amount, charged_amount, currency, paid_at, received_on, gateway_account_id,
          outcome)
        select ${w.org.id}, ${w.victoria.id}, ${w.live.id}, ${w.live.account_ref},
          ${w.live.mode}::paystack_mode, 'PERF-' || g, 'dedicated_nuban', 1000, 1000, 'NGN',
          now() - make_interval(mins => g), current_date - (g % 300), ${w.live.gateway_account_id},
          (case when g % 10 = 0 then 'queued' else 'receipted' end)::paystack_transaction_outcome
        from generate_series(1, 50000) g`)
      await tx.execute(sql`
        insert into unmatched_money (organization_id, entity_id, paystack_transaction_id, amount,
          currency, received_on, reason)
        select organization_id, entity_id, id, amount, currency, received_on, 'unknown_account'
        from paystack_transactions
        where organization_id = ${w.org.id} and outcome = 'queued'`)
      await tx.execute(sql`analyze unmatched_money`)
      await tx.execute(sql`analyze paystack_transactions`)
      const ctx = w.ctx.tunde
      const times: number[] = []
      for (let i = 0; i < 20; i++) {
        const started = performance.now()
        const page = await listUnmatched(ctx, { page: 1 + (i % 5), pageSize: 25, status: 'open' })
        times.push(performance.now() - started)
        expect(page.total).toBe(5000)
      }
      if (PERF) expect(p95(times)).toBeLessThan(100)
    }))

  it('runs a sweep batch of 100 events within 5 s', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      const answers = []
      for (let i = 0; i < 100; i++) {
        const v = w.transfer('1000.00')
        answers.push(v)
        await w.store(v)
      }
      await tx.execute(sql`update provider_events set next_attempt_at = now()
        where organization_id = ${w.org.id}`)
      const started = performance.now()
      const run = await processDueEvents(w.deps(w.answerBy(...answers)), {
        scope: { organizationId: w.org.id },
      })
      const took = performance.now() - started
      expect(run.verified).toBe(100)
      if (PERF) expect(took).toBeLessThan(5_000)
    }))

  // Finance slice 12 PR 2: the pay page's server time, link read to HTML, logo-less.
  it('draws GET /pay/:token at p95 under 150 ms', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const token = await w.tokenOf()
      const times: number[] = []
      for (let i = 0; i < 20; i++) {
        const started = performance.now()
        const res = await w.app.request(`/pay/${token}`)
        times.push(performance.now() - started)
        expect(res.status).toBe(200)
      }
      if (PERF) expect(p95(times)).toBeLessThan(150)
    }))
})
