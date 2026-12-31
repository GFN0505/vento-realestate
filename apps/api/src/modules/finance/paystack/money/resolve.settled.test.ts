import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { VerifiedTransaction } from '@/integrations/paystack/gateway'
import { runCatchUp } from '@/modules/ledger/catch-up/run'
import { ledgerOf } from '@/modules/ledger/posting.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { startBooks } from '@/test/factories'
import { readSettlements } from '../settlements/pull'
import {
  daysAgo,
  lineOf,
  paystackScript,
  settlementOf,
  settlementsOf,
} from '../settlements/settlements.test-world'
import { noSleep } from '../virtual-accounts/virtual-accounts.test-world'
import { paidAtOn } from './money.test-world'
import { type ResolveWorld, resolveWorld } from './resolve.test-world'

// Resolving the queue against PR 1's settlements and fees, and against the catch-up (Finance slice
// 13 plan §2 rules 1–4, 9–11): however the order falls, the fee posts once, and Paystack
// clearing and suspense both end nil.

const T = { timeout: 120_000 }

/** Paystack pays out `v` less its ₦300 fee, and Vento reads it. */
async function settleOut(
  w: ResolveWorld,
  v: VerifiedTransaction,
  naira: string,
  s = settlementOf(naira, { totalFeesKobo: '30000' }),
) {
  const transport = paystackScript({
    settlements: [[s]],
    lines: { [s.id]: [[lineOf(v, { feesKobo: '30000' })]] },
    verify: [v],
  })
  await readSettlements(
    {
      db: w.tx,
      transport,
      liveKeys: false,
      sleep: noSleep,
      today: TODAY,
      mailer: w.mailer,
      storage: w.storage,
    },
    w.lineage,
    { force: true },
  )
}

const entries = async (w: ResolveWorld, key: string) =>
  (await ledgerOf(w.tx, w.org.id, w.victoria.id)).filter((e) => e.key === key)

async function expectAllNil(w: ResolveWorld) {
  expect(await w.balance('2290')).toBe('0.00')
  expect(await w.balance(await w.gatewayCode())).toBe('0.00')
  const c = await w.checks()
  expect(c.unmatched.state).toBe('done')
  expect(c.suspense.state).toBe('done')
  expect(c.clearing.state).toBe('done')
}

const openId = async (w: ResolveWorld) => {
  const r = await w.tx.execute<{ id: string }>(sql`select id from unmatched_money
    where organization_id = ${w.org.id} and status = 'open'`)
  return r.rows[0]?.id ?? ''
}

async function world(tx: Parameters<typeof resolveWorld>[0], o = {}) {
  return { ...(await resolveWorld(tx, o)), tx }
}

const stranger = (w: ResolveWorld, o: Partial<VerifiedTransaction> = {}) =>
  w.transfer('1000000.00', {
    to: { customerCode: 'CUS_nobody', accountNumber: '9900000001' },
    ...o,
  })

describe('a queued payment that Paystack pays out', T, () => {
  it('settled, then matched: one fee, one payout, clearing and suspense nil', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const t = stranger(w)
      await w.settle(t)
      await settleOut(w, t, '999700.00')
      expect(await settlementsOf(tx, w.org.id)).toMatchObject([{ check: 'agrees' }])
      await w.match(w.tunde.user, await openId(w), w.adaezeSale)
      expect(await entries(w, 'paystack_transaction:fee')).toHaveLength(1)
      expect(await entries(w, 'paystack_settlement:settled')).toHaveLength(1)
      expect((await entries(w, 'receipt:recorded'))[0]?.lines).toEqual([
        'Dr 2290 1000000.00',
        'Cr 2200 1000000.00',
      ])
      await expectAllNil(w)
    }))

  it('matched, then settled with the fee only known then: the fee still posts once', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const t = stranger(w, { feesKobo: null })
      await w.settle(t)
      await w.match(w.tunde.user, await openId(w), w.adaezeSale)
      expect(await entries(w, 'paystack_transaction:fee')).toHaveLength(0)
      // Read twice: the same Paystack settlement, so the second read changes nothing.
      const s = settlementOf('999700.00', { totalFeesKobo: '30000' })
      await settleOut(w, t, '999700.00', s)
      await settleOut(w, t, '999700.00', s)
      expect(await entries(w, 'paystack_transaction:fee')).toHaveLength(1)
      await expectAllNil(w)
    }))

  it('a settled Paystack receipt reversed and matched again leaves clearing nil throughout', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const t = w.transfer('1000000.00')
      const done = await w.settle(t)
      if (done.kind !== 'receipted') throw new Error('expected receipted')
      await settleOut(w, t, '999700.00')
      await w.reverse(done.receiptIds[0] ?? '')
      expect(await w.balance(await w.gatewayCode())).toBe('0.00')
      expect(await w.balance('2290')).toBe('-1000000.00')
      expect((await w.checks()).clearing.state).toBe('done')
      await w.match(w.tunde.user, await openId(w), w.chidiSale)
      expect(await entries(w, 'paystack_transaction:fee')).toHaveLength(1)
      await expectAllNil(w)
    }))
})

describe('before the books start', T, () => {
  it('reversed and matched again before the start: the catch-up leaves suspense nil', () =>
    withRollback(async (tx) => {
      const w = await world(tx, { started: false })
      const t = w.transfer('1000000.00')
      const done = await w.settle(t)
      if (done.kind !== 'receipted') throw new Error('expected receipted')
      await w.reverse(done.receiptIds[0] ?? '')
      await w.match(w.tunde.user, await openId(w), w.chidiSale)
      await startBooks(tx, w.org, w.victoria.id, { startOn: daysAgo(2) })
      expect(await runCatchUp(tx, w.org.id, w.victoria.id)).toMatchObject({ outcome: 'finished' })
      expect(await w.balance('2290')).toBe('0.00')
      expect(await entries(w, 'unmatched_money:received')).toEqual([])
    }))

  it('paid before a later start, reversed after it: into suspense, then matched from there', () =>
    withRollback(async (tx) => {
      const w = await world(tx, { started: false })
      const t = w.transfer('1000000.00', { paidAt: paidAtOn(daysAgo(5)) })
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update subscriptions set subscribed_on = ${daysAgo(20)}
        where id in (${w.adaezeSale}, ${w.chidiSale})`)
      await tx.execute(sql`set local session_replication_role = origin`)
      const done = await w.settle(t)
      if (done.kind !== 'receipted') throw new Error('expected receipted')
      await startBooks(tx, w.org, w.victoria.id, { startOn: daysAgo(2) })
      await runCatchUp(tx, w.org.id, w.victoria.id)
      await w.reverse(done.receiptIds[0] ?? '')
      const [rev] = await entries(w, 'receipt:reversed_to_suspense')
      expect(rev?.lines).toEqual(['Cr 2290 1000000.00', 'Dr 2200 1000000.00'])
      const id = await openId(w)
      expect((await w.preview(w.tunde.user, id, w.chidiSale)).postsFrom).toBe('suspense')
      await w.match(w.tunde.user, id, w.chidiSale)
      expect(await w.balance('2290')).toBe('0.00')
    }))
})
