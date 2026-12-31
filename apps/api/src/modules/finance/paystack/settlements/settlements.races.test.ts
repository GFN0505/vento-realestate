import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import type { PaystackTransport, VerifiedTransaction } from '@/integrations/paystack/gateway'
import { ledgerOf } from '@/modules/ledger/posting.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { processDueEvents, processEvent } from '../money/events'
import { moneyWorld, transactionsOf } from '../money/money.test-world'
import { settleReference } from '../money/settle'
import { noSleep } from '../virtual-accounts/virtual-accounts.test-world'
import { type PullDeps, readSettlements } from './pull'
import { lineOf, paystackScript, settlementOf, settlementsOf } from './settlements.test-world'
import { storeSettlement } from './store'

// Races on committed data (Finance slice 13 plan §9 "Races and lock order"): the webhook, the
// sweep and the settlement read meeting on one payment, two reads at once, and two stores of one
// settlement. One fee, one settlement, one payout entry.

const T = { timeout: 120_000 }

const committed = () => db.transaction((tx) => moneyWorld(tx))
type World = Awaited<ReturnType<typeof committed>>

const pullDeps = (w: World, transport: PaystackTransport): PullDeps => ({
  db,
  transport,
  liveKeys: false,
  sleep: noSleep,
  today: TODAY,
  mailer: w.mailer,
  storage: w.storage,
})

const counts = async (w: World) => {
  const keys = (await ledgerOf(db, w.org.id)).map((e) => e.key)
  return {
    fee: keys.filter((k) => k === 'paystack_transaction:fee').length,
    settled: keys.filter((k) => k === 'paystack_settlement:settled').length,
    settlements: (await settlementsOf(db, w.org.id)).length,
    transactions: (await transactionsOf(db, w.org.id)).length,
  }
}

const settled = (v: VerifiedTransaction, naira: string) => {
  const s = settlementOf(naira)
  return {
    s,
    script: {
      settlements: [[s]],
      lines: { [s.id]: [[lineOf({ ...v, feesKobo: '30000' })]] },
      verify: [v],
    },
  }
}

describe('one payment reached by every path at once', T, () => {
  it.each([
    ['Verify gives the fee', '30000'],
    ['only the settlement gives the fee', null],
  ])('posts one fee and one payout when %s', async (_, feesKobo) => {
    const w = await committed()
    const v = w.transfer('1000.00', { feesKobo })
    const eventId = await w.store(v, { on: db })
    const p = w.answerBy(v)
    const deps = w.deps(p, { db })
    const { script } = settled(v, '700.00')
    await Promise.all([
      processEvent(deps, w.org.id, eventId),
      processDueEvents(deps, { scope: { organizationId: w.org.id } }),
      settleReference(deps, { ...w.lineage, reference: v.reference }),
      readSettlements(pullDeps(w, paystackScript(script)), w.lineage),
    ])
    // A read that ran before the payment was placed by another path has placed it itself.
    expect(await counts(w)).toEqual({ fee: 1, settled: 1, settlements: 1, transactions: 1 })
  })
})

describe('two reads of one account at once', T, () => {
  it('store the settlement and fill the fee once', async () => {
    const w = await committed()
    const v = w.transfer('1000.00', { feesKobo: null })
    await settleReference(w.deps(w.answer(v), { db }), { ...w.lineage, reference: v.reference })
    const { script } = settled(v, '700.00')
    const runs = await Promise.all([
      readSettlements(pullDeps(w, paystackScript(script)), w.lineage),
      readSettlements(pullDeps(w, paystackScript(script)), w.lineage),
    ])
    expect(runs.reduce((n, r) => n + r.stored, 0)).toBe(1)
    expect(runs.map((r) => r.outcome)).not.toContain('failed')
    expect(await counts(w)).toEqual({ fee: 1, settled: 1, settlements: 1, transactions: 1 })
  })
})

describe('two stores of one settlement at once', T, () => {
  it('give one "stored" and one "already", with no deadlock', async () => {
    const w = await committed()
    const v = w.transfer('1000.00', { feesKobo: null })
    await settleReference(w.deps(w.answer(v), { db }), { ...w.lineage, reference: v.reference })
    await db.execute(sql`insert into paystack_settlement_pulls (organization_id, entity_id,
        account_ref, mode)
      values (${w.org.id}, ${w.victoria.id}, ${w.lineage.accountRef}, ${w.lineage.mode})`)
    const input = {
      ...w.lineage,
      connectionId: w.live.id,
      bankAccountId: w.wema,
      gatewayAccountId: w.live.gateway_account_id,
      settlement: settlementOf('700.00'),
      lines: [lineOf({ ...v, feesKobo: '30000' })],
    }
    const store = () => db.transaction((tx) => storeSettlement(tx, input))
    const both = await Promise.all([store(), store()])
    expect(both.map((r) => r.kind).sort()).toEqual(['already', 'stored'])
    expect(await counts(w)).toEqual({ fee: 1, settled: 1, settlements: 1, transactions: 1 })
  })
})

describe('a store while another payment of the same Paystack account settles', T, () => {
  it('finishes both without a deadlock', async () => {
    const w = await committed()
    const v = w.transfer('1000.00')
    await settleReference(w.deps(w.answer(v), { db }), { ...w.lineage, reference: v.reference })
    const late = w.transfer('2000.00')
    const s = settlementOf('1700.00')
    const [stored, placed] = await Promise.all([
      db.transaction((tx) =>
        storeSettlement(tx, {
          ...w.lineage,
          connectionId: w.live.id,
          bankAccountId: w.wema,
          gatewayAccountId: w.live.gateway_account_id,
          settlement: s,
          lines: [lineOf(v), lineOf(late)],
        }),
      ),
      settleReference(w.deps(w.answer(late), { db }), {
        ...w.lineage,
        reference: late.reference,
      }),
    ])
    expect(stored.kind).toBe('stored')
    expect(placed.kind).toBe('receipted')
    expect(await counts(w)).toEqual({ fee: 2, settled: 1, settlements: 1, transactions: 2 })
  })
})
