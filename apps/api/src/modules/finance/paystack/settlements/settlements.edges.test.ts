import { addDays } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { paystackFailure } from '@/integrations/paystack/scripted'
import { runCatchUp } from '@/modules/ledger/catch-up/run'
import { PAYSTACK_CLEARING_CHECK } from '@/modules/ledger/close/checklist/paystack'
import { ledgerOf } from '@/modules/ledger/posting.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { startBooks } from '@/test/factories'
import { paidAtOn, transactionsOf } from '../money/money.test-world'
import { auditsOf } from '../paystack.test-world'
import { lineagesDue, pullBackoffMinutes, readSettlements } from './pull'
import {
  daysAgo,
  gatewayBalance,
  lineOf,
  paystackScript,
  type SettlementsWorld,
  settlementOf,
  settlementsOf,
  settlementsWorld,
} from './settlements.test-world'
import { storeSettlement } from './store'

// Gap cases for Finance slice 13 PR 1 (plan §2 rules 1–4, §9): money to the kobo, a negative
// company part of the fee, posting once however a settlement is read again, locked months, books
// not started, and the boundaries of the unplaced wait.

const T = { timeout: 120_000 }

const entries = async (w: SettlementsWorld, key: string) =>
  (await ledgerOf(w.tx, w.org.id)).filter((e) => e.key === key)
const feeEntries = (w: SettlementsWorld) => entries(w, 'paystack_transaction:fee')
const settledEntries = (w: SettlementsWorld) => entries(w, 'paystack_settlement:settled')
const balance = (w: SettlementsWorld) => gatewayBalance(w.tx, w.org.id, w.live.gateway_account_id)
const scopeOf = (w: SettlementsWorld, through = TODAY) => ({
  organizationId: w.org.id,
  entityId: w.victoria.id,
  companyName: 'Victoria Gardens Dev. Ltd',
  span: { from: w.startOn, through, label: 'test span' },
  startOn: w.startOn,
  viewer: w.ctx.tunde.member,
})
const storeInput = (w: SettlementsWorld) => ({
  ...w.lineage,
  connectionId: w.live.id,
  bankAccountId: w.wema,
  gatewayAccountId: w.live.gateway_account_id,
})

/** ₦100,000 credited, ₦100,500 taken (the buyer paid ₦500 towards a ₦300 fee). */
const PASSED_ON = { amountKobo: '10050000', requestedAmountKobo: '10000000' }

describe('a buyer who paid more towards the fee than it cost', T, () => {
  it('posts the ₦200 the other way (Dr gateway / Cr 6410) and clearing still reaches nil', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const v = await w.paid('100000.00', PASSED_ON)
      const [fee] = await feeEntries(w)
      expect(fee?.lines).toEqual([
        expect.stringMatching(/^Cr 6410 200\.00$/),
        expect.stringMatching(/^Dr 1180-\d+ 200\.00$/),
      ])
      expect(await balance(w)).toBe('100200.00')
      expect(await PAYSTACK_CLEARING_CHECK.run(tx, scopeOf(w))).toMatchObject({ state: 'done' })
      const s = settlementOf('100200.00')
      await w.pull({ settlements: [[s]], lines: { [s.id]: [[lineOf(v)]] } })
      expect((await settlementsOf(tx, w.org.id))[0]?.check).toBe('agrees')
      expect(await balance(w)).toBe('0.00')
    }))

  it('posts the same when the settlement is what fills the fee', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const v = await w.paid('100000.00', { ...PASSED_ON, feesKobo: null })
      const s = settlementOf('100200.00')
      await w.pull({
        settlements: [[s]],
        lines: { [s.id]: [[lineOf({ ...v, feesKobo: '30000' })]] },
      })
      const [fee, ...more] = await feeEntries(w)
      expect(more).toEqual([])
      expect(fee?.lines[0]).toBe('Cr 6410 200.00')
      expect(await balance(w)).toBe('0.00')
    }))

  it('posts no fee when the buyer paid exactly the fee, and clearing agrees', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      await w.paid('100000.00', { amountKobo: '10030000', requestedAmountKobo: '10000000' })
      expect(await feeEntries(w)).toEqual([])
      expect(await balance(w)).toBe('100000.00')
      expect(await PAYSTACK_CLEARING_CHECK.run(tx, scopeOf(w))).toMatchObject({ state: 'done' })
      expect(await runCatchUp(tx, w.org.id, w.victoria.id)).toMatchObject({ posted: 0 })
    }))

  it('posts no fee when Paystack charged none', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const v = await w.paid('1000.00', { feesKobo: '0' })
      expect(await feeEntries(w)).toEqual([])
      const s = settlementOf('1000.00')
      await w.pull({ settlements: [[s]], lines: { [s.id]: [[lineOf(v)]] } })
      expect((await settlementsOf(tx, w.org.id))[0]?.check).toBe('agrees')
      expect(await balance(w)).toBe('0.00')
    }))
})

describe('kobo', T, () => {
  const three = async (w: SettlementsWorld) => [
    await w.paid('1000.10', { feesKobo: '1' }),
    await w.paid('1000.20', { feesKobo: '2' }),
    await w.paid('1000.70', { feesKobo: '3' }),
  ]

  it('adds up to the kobo and leaves clearing at exactly nil', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const paid = await three(w)
      const s = settlementOf('3000.94')
      await w.pull({ settlements: [[s]], lines: { [s.id]: [paid.map((v) => lineOf(v))] } })
      const [row] = await settlementsOf(tx, w.org.id)
      expect(row).toMatchObject({ check: 'agrees', expected: '3000.94', difference: '0.00' })
      expect(await feeEntries(w)).toHaveLength(3)
      expect(await balance(w)).toBe('0.00')
    }))

  it('flags a single kobo short and leaves it on clearing', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const paid = await three(w)
      const s = settlementOf('3000.93')
      await w.pull({ settlements: [[s]], lines: { [s.id]: [paid.map((v) => lineOf(v))] } })
      const [row] = await settlementsOf(tx, w.org.id)
      expect(row).toMatchObject({ check: 'differs', difference: '-0.01' })
      expect(await balance(w)).toBe('0.01')
      expect(await PAYSTACK_CLEARING_CHECK.run(tx, scopeOf(w))).toMatchObject({
        state: 'open',
        amount: '0.01',
      })
    }))
})

describe('posting once', T, () => {
  it('a settlement listing a fee Verify already gave posts no second fee', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const v = await w.paid('1000.00')
      const s = settlementOf('700.00')
      await w.pull({ settlements: [[s]], lines: { [s.id]: [[lineOf(v)]] } })
      await runCatchUp(tx, w.org.id, w.victoria.id)
      expect(await feeEntries(w)).toHaveLength(1)
      expect(await settledEntries(w)).toHaveLength(1)
    }))

  it('storing the same settlement again answers "already" and posts nothing more', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const v = await w.paid('1000.00', { feesKobo: null })
      const input = {
        ...storeInput(w),
        settlement: settlementOf('700.00'),
        lines: [lineOf({ ...v, feesKobo: '30000' })],
      }
      const first = await tx.transaction((t) => storeSettlement(t, input))
      const again = await tx.transaction((t) => storeSettlement(t, input))
      expect(first).toMatchObject({ kind: 'stored', check: 'agrees' })
      expect(again).toMatchObject({ kind: 'already', id: 'id' in first ? first.id : '' })
      expect(await feeEntries(w)).toHaveLength(1)
      expect(await settledEntries(w)).toHaveLength(1)
      expect(await auditsOf(tx, w.org.id, 'finance.paystack.settlement_recorded')).toHaveLength(1)
    }))

  it('a second settlement naming a paid-out payment differs, never relinks or re-posts', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const v = await w.paid('1000.00', { feesKobo: null })
      const line = lineOf({ ...v, feesKobo: '30000' })
      const first = settlementOf('700.00', { day: daysAgo(1) })
      const second = settlementOf('700.00')
      await w.pull({
        settlements: [[second, first]],
        lines: { [first.id]: [[line]], [second.id]: [[line]] },
      })
      const rows = await settlementsOf(tx, w.org.id)
      expect(rows.map((r) => r.check)).toEqual(['agrees', 'differs'])
      const linked = await tx.execute<{ settlement_id: string }>(sql`select settlement_id
        from paystack_transactions where organization_id = ${w.org.id}`)
      expect(linked.rows).toEqual([{ settlement_id: rows[0]?.id }])
      expect(await feeEntries(w)).toHaveLength(1)
      // Both posted at what Paystack paid; the second stays visible on clearing.
      expect(await settledEntries(w)).toHaveLength(2)
      expect(await balance(w)).toBe('-700.00')
    }))

  it('a payment listed on two pages of one settlement is flagged, linked and charged once', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const v = await w.paid('1000.00', { feesKobo: null })
      const line = lineOf({ ...v, feesKobo: '30000' })
      const s = settlementOf('700.00')
      await w.pull({ settlements: [[s]], lines: { [s.id]: [[line], [line]] } })
      expect((await settlementsOf(tx, w.org.id))[0]?.check).toBe('differs')
      expect(await feeEntries(w)).toHaveLength(1)
    }))
})

describe('the unplaced wait', T, () => {
  const ghost = (reference: string) => ({ reference, amountKobo: '100000', feesKobo: '300' })
  const on = async (w: SettlementsWorld, today: string, refs: string[]) => {
    const s = settlementOf('700.00', { id: 'fixed-id' })
    const script = { settlements: [[s]], lines: { [s.id]: [refs.map((r) => lineOf(ghost(r)))] } }
    await w.clearWait()
    return w.pull(script, { force: true, deps: { today } })
  }

  it('still waits 2 days after the settlement date and stores on the 3rd', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      expect(await on(w, addDays(TODAY, 2), ['ghost-a'])).toMatchObject({ stored: 0, waiting: 1 })
      expect(await on(w, addDays(TODAY, 3), ['ghost-a'])).toMatchObject({ stored: 1, flagged: 1 })
    }))

  it('keeps at most 20 unknown references but counts every payment', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const refs = Array.from({ length: 21 }, (_, i) => `ghost-${i}`)
      await on(w, addDays(TODAY, 3), refs)
      const [row] = await settlementsOf(tx, w.org.id)
      expect(row?.unknown_references).toEqual(refs.slice(0, 20))
      expect(row?.payments).toBe(21)
    }))

  it('keeps a reference holding quotes, commas and braces exactly as Paystack sent it', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const odd = ['a"b\\c,{d}', 'NULL']
      await on(w, addDays(TODAY, 3), odd)
      expect((await settlementsOf(tx, w.org.id))[0]?.unknown_references).toEqual(odd)
    }))
})

describe('locked months and the books’ start', T, () => {
  const thisMonth = `${TODAY.slice(0, 7)}-01`
  const lastMonthEnd = addDays(thisMonth, -1)
  const locked = {
    startOn: addDays(`${lastMonthEnd.slice(0, 7)}-01`, -1),
    lockedThrough: lastMonthEnd,
  }

  it('dates a settlement and the fee it fills on the first open day', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx, locked)
      const v = await w.paid('1000.00', { paidAt: paidAtOn(lastMonthEnd), feesKobo: null })
      const s = settlementOf('700.00', { day: lastMonthEnd })
      await w.pull({
        settlements: [[s]],
        lines: { [s.id]: [[lineOf({ ...v, feesKobo: '30000' })]] },
      })
      const [fee] = await feeEntries(w)
      const [settled] = await settledEntries(w)
      expect(fee?.entryDate).toBe(thisMonth)
      expect(settled?.entryDate).toBe(thisMonth)
      // The settlement keeps Paystack's own day.
      expect((await settlementsOf(tx, w.org.id))[0]?.settled_on).toBe(lastMonthEnd)
    }))

  it('stores before the books start, and the catch-up posts the fee and the payout once', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx, { started: false })
      const v = await w.paid('1000.00', { feesKobo: null })
      const s = settlementOf('700.00')
      await w.pull({
        settlements: [[s]],
        lines: { [s.id]: [[lineOf({ ...v, feesKobo: '30000' })]] },
      })
      expect(await settledEntries(w)).toEqual([])
      await startBooks(tx, w.org, w.victoria.id, { startOn: daysAgo(1) })
      await runCatchUp(tx, w.org.id, w.victoria.id)
      await runCatchUp(tx, w.org.id, w.victoria.id)
      expect(await feeEntries(w)).toHaveLength(1)
      expect(await settledEntries(w)).toHaveLength(1)
    }))

  it('posts nothing for a payout Paystack deducted down to zero', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const v = await w.paid('1000.00')
      const s = settlementOf('700.00', { effectiveAmountKobo: '0', deductionsKobo: '70000' })
      await w.pull({ settlements: [[s]], lines: { [s.id]: [[lineOf(v)]] } })
      expect((await settlementsOf(tx, w.org.id))[0]?.check).toBe('deducted')
      expect(await settledEntries(w)).toEqual([])
      expect(await balance(w)).toBe('700.00')
    }))
})

describe('clearing as at a day before the payout', T, () => {
  it('counts a payment paid out after the span’s end as still owed', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const v = await w.paid('1000.00', { paidAt: paidAtOn(daysAgo(3)) })
      const s = settlementOf('700.00', { day: daysAgo(1) })
      await w.pull({ settlements: [[s]], lines: { [s.id]: [[lineOf(v)]] } })
      for (const through of [daysAgo(4), daysAgo(2), daysAgo(1), TODAY]) {
        expect(await PAYSTACK_CLEARING_CHECK.run(tx, scopeOf(w, through))).toMatchObject({
          state: 'done',
        })
      }
    }))
})

describe('a read that fails part way', T, () => {
  it('keeps what was stored, stores nothing half-read, and finishes next time', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const a = await w.paid('1000.00')
      const b = await w.paid('2000.00', { feesKobo: null })
      const first = settlementOf('700.00', { day: daysAgo(1) })
      const second = settlementOf('1700.00')
      const script = {
        settlements: [[second, first]],
        lines: {
          [first.id]: [[lineOf(a)]],
          [second.id]: [[lineOf({ ...b, feesKobo: '30000' })]],
        },
      }
      const transport = paystackScript(script)
      const bind = transport.bind.bind(transport)
      transport.bind = (key) => {
        const g = bind(key)
        return {
          ...g,
          listSettlementTransactions: async (id, input) =>
            id === second.id
              ? paystackFailure('unavailable', 502)
              : g.listSettlementTransactions(id, input),
        }
      }
      const failed = await readSettlements(w.pullDeps(transport), w.lineage)
      expect(failed).toMatchObject({ outcome: 'failed', stored: 1 })
      expect(await settlementsOf(tx, w.org.id)).toHaveLength(1)
      expect(await feeEntries(w)).toHaveLength(1)
      await w.clearWait()
      expect(await w.pull(script, { force: true })).toMatchObject({ outcome: 'done', stored: 1 })
      expect(await feeEntries(w)).toHaveLength(2)
    }))

  it('waits 1, 2, 4 minutes and never more than 60', () => {
    expect([1, 2, 3, 6, 7, 40].map(pullBackoffMinutes)).toEqual([1, 2, 4, 32, 60, 60])
  })

  it('leaves an account another run holds, even when asked now, until the lease ends', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      await w.pull({ settlements: [[]] })
      await tx.execute(sql`update paystack_settlement_pulls
        set lease_until = now() + interval '1 minute' where organization_id = ${w.org.id}`)
      expect((await w.pull({ settlements: [[]] }, { force: true })).outcome).toBe('busy')
      await tx.execute(sql`update paystack_settlement_pulls
        set lease_until = now() - interval '1 second' where organization_id = ${w.org.id}`)
      expect((await w.pull({ settlements: [[]] }, { force: true })).outcome).toBe('done')
    }))

  it('places an unknown payment once however often the settlement is read', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const v = w.transfer('1000.00')
      const s = settlementOf('700.00')
      const script = { settlements: [[s]], lines: { [s.id]: [[lineOf(v)]] }, verify: [v] }
      expect(await w.pull(script)).toMatchObject({ stored: 1, placed: 1 })
      await w.clearWait()
      expect(await w.pull(script, { force: true })).toMatchObject({ stored: 0, placed: 0 })
      expect(await transactionsOf(tx, w.org.id)).toHaveLength(1)
      expect(await feeEntries(w)).toHaveLength(1)
    }))
})

describe('which ended connections are still read', T, () => {
  const endedDaysAgo = async (w: SettlementsWorld, days: number) => {
    await w.tx.execute(sql`set local session_replication_role = replica`)
    await w.tx.execute(sql`update paystack_connections set status = 'disconnected',
      ended_at = now() - make_interval(days => ${days}), ended_by_user_id = ${w.tunde.user.id}
      where organization_id = ${w.org.id}`)
    await w.tx.execute(sql`set local session_replication_role = origin`)
  }

  it('reads one disconnected 59 days ago with its kept key, not one 61 days ago', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const due = () => lineagesDue(tx, { liveKeys: false, limit: 30, organizationId: w.org.id })
      await endedDaysAgo(w, 59)
      expect(await due()).toEqual([w.lineage])
      expect((await w.pull({ settlements: [[]] })).outcome).toBe('done')
      await endedDaysAgo(w, 61)
      expect(await due()).toEqual([])
    }))
})
