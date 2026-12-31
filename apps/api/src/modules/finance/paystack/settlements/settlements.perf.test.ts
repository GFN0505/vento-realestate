import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { PAYSTACK_CLEARING_CHECK } from '@/modules/ledger/close/checklist/paystack'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { settleReference } from '../money/settle'
import { listSettlements } from './read-settlements'
import { settlementOf, settlementsWorld } from './settlements.test-world'
import { storeSettlement } from './store'

// Finance slice 13's budgets (plan §5 "Performance"): storing a settlement of 1,000 payments
// (one linking update, whatever the count), the clearing check and the settlements panel at p95,
// and settleReference with its fee. The clearing check runs first: a rolled-back bulk insert
// leaves dead rows until autovacuum, which would time the test's own leftovers. Measured in every run over a smaller world; the full worlds
// and the budgets are asserted alone (`PERF=1`), as the other perf suites do.

const T = { timeout: 600_000 }
const PERF = process.env.PERF === '1'
const TRANSACTIONS = PERF ? 500_000 : 20_000
const UNSETTLED = PERF ? 20_000 : 2_000

const p95 = (times: number[]) =>
  [...times].sort((a, b) => a - b)[Math.floor(times.length * 0.95)] ?? 0

type World = Awaited<ReturnType<typeof settlementsWorld>>

/** `n` transactions straight in (the guards allow inserts), each ₦1,000 with a ₦3 fee. */
async function transactions(w: World, n: number, tag: string, settlementId: string | null = null) {
  await w.tx.execute(sql`
    insert into paystack_transactions (organization_id, entity_id, connection_id, account_ref,
      mode, reference, channel, amount, charged_amount, fees, currency, paid_at, received_on,
      gateway_account_id, outcome, settlement_id)
    select ${w.org.id}, ${w.victoria.id}, ${w.live.id}, ${w.live.account_ref},
      ${w.live.mode}::paystack_mode, ${tag} || g, 'dedicated_nuban', 1000, 1000, 3, 'NGN',
      now() - make_interval(mins => g), current_date - (g % 25), ${w.live.gateway_account_id},
      'receipted'::paystack_transaction_outcome, ${settlementId}::uuid
    from generate_series(1, ${n}) g`)
}

describe('Paystack settlements performance', T, () => {
  it('runs the clearing check at p95 under 150 ms', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      // The rest paid out by one settlement long ago (straight in: the link guard is on update).
      const old = await tx.execute<{ id: string }>(sql`
        insert into paystack_settlements (organization_id, entity_id, connection_id, account_ref,
          mode, paystack_id, currency, total_processed, total_fees, total_amount,
          effective_amount, settled_on, bank_account_id, gateway_account_id, payments, expected,
          difference, "check")
        values (${w.org.id}, ${w.victoria.id}, ${w.live.id}, ${w.live.account_ref},
          ${w.live.mode}::paystack_mode, 'OLD', 'NGN', 1, 0, 1, 1, ${w.startOn}, ${w.wema},
          ${w.live.gateway_account_id}, 1, 1, 0, 'agrees')
        returning id`)
      await transactions(w, TRANSACTIONS - UNSETTLED, 'S-', old.rows[0]?.id ?? null)
      await transactions(w, UNSETTLED, 'U-')
      await tx.execute(sql`analyze paystack_transactions`)
      const scope = {
        organizationId: w.org.id,
        entityId: w.victoria.id,
        companyName: 'Victoria Gardens Dev. Ltd',
        span: { from: w.startOn, through: TODAY, label: 'December 2026' },
        startOn: w.startOn,
        viewer: w.ctx.tunde.member,
      }
      const times: number[] = []
      for (let i = 0; i < 20; i++) {
        const started = performance.now()
        const r = await PAYSTACK_CLEARING_CHECK.run(tx, scope)
        times.push(performance.now() - started)
        // Straight-in transactions have no receipts posted: one gateway differs by all of them.
        expect(r).toMatchObject({ state: 'open', count: 1 })
      }
      if (PERF) expect(p95(times)).toBeLessThan(150)
    }))

  it('stores a settlement of 1,000 payments within 2 s of database time', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      await transactions(w, TRANSACTIONS - 1000, 'BG-')
      await transactions(w, 1000, 'S1-')
      await tx.execute(sql`analyze paystack_transactions`)
      const lines = Array.from({ length: 1000 }, (_, i) => ({
        reference: `S1-${i + 1}`,
        amountKobo: '100000',
        requestedAmountKobo: '100000',
        feesKobo: '300',
        currency: 'NGN',
      }))
      const s = settlementOf('997000.00')
      const started = performance.now()
      const stored = await tx.transaction((t) =>
        storeSettlement(t, {
          ...w.lineage,
          connectionId: w.live.id,
          bankAccountId: w.wema,
          gatewayAccountId: w.live.gateway_account_id,
          settlement: s,
          lines,
        }),
      )
      const took = performance.now() - started
      expect(stored).toMatchObject({ kind: 'stored', check: 'agrees' })
      if (PERF) expect(took).toBeLessThan(2_000)
    }))

  it('lists 5,000 settlements at p95 under 100 ms', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      await tx.execute(sql`
        insert into paystack_settlements (organization_id, entity_id, connection_id, account_ref,
          mode, paystack_id, currency, total_processed, total_fees, total_amount,
          effective_amount, settled_on, bank_account_id, gateway_account_id, payments, expected,
          difference, "check")
        select ${w.org.id}, ${w.victoria.id}, ${w.live.id}, ${w.live.account_ref},
          ${w.live.mode}::paystack_mode, 'P-' || g, 'NGN', 1000, 3, 997,
          (case when g % 20 = 0 then 995 else 997 end), current_date - (g % 3000),
          ${w.wema}, ${w.live.gateway_account_id}, 1, 997,
          (case when g % 20 = 0 then -2 else 0 end),
          (case when g % 20 = 0 then 'differs' else 'agrees' end)::paystack_settlement_check
        from generate_series(1, 5000) g`)
      await tx.execute(sql`analyze paystack_settlements`)
      const times: number[] = []
      for (let i = 0; i < 20; i++) {
        const started = performance.now()
        const page = await listSettlements(w.ctx.tunde, {
          entityId: w.victoria.id,
          flagged: i % 2 === 0,
          page: 1 + (i % 4),
          pageSize: 25,
        })
        times.push(performance.now() - started)
        expect(page.total).toBe(i % 2 === 0 ? 250 : 5000)
      }
      if (PERF) expect(p95(times)).toBeLessThan(100)
    }))

  it('settles a transfer with its fee within 160 ms of database time', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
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
      if (PERF) expect(p95(times)).toBeLessThan(160)
    }))
})
