import { addDays } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { paystackFailure } from '@/integrations/paystack/scripted'
import { runCatchUp } from '@/modules/ledger/catch-up/run'
import { ledgerOf } from '@/modules/ledger/posting.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { startBooks } from '@/test/factories'
import { processEvent } from '../money/events'
import { paidAtOn, transactionsOf } from '../money/money.test-world'
import { auditsOf } from '../paystack.test-world'
import { lineagesDue, readSettlements } from './pull'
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

// Paystack settlements (Finance slice 13 plan §9 "Settlements", "Fees"): Paystack's fee posts once
// per payment (Dr 6410 / Cr the gateway's 1180 child), each settlement is read, stored once,
// checked and posted at exactly what Paystack paid (Dr the Settles-to bank / Cr 1180), and a
// difference is flagged, never plugged. Paystack is scripted per test.

const T = { timeout: 120_000 }

const entries = async (w: SettlementsWorld, key: string) =>
  (await ledgerOf(w.tx, w.org.id)).filter((e) => e.key === key)

describe('the fee', T, () => {
  it('posts once per payment when Verify gives it: Dr 6410 / Cr the gateway', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      await w.paid('500000.00')
      const fees = await entries(w, 'paystack_transaction:fee')
      expect(fees).toHaveLength(1)
      expect(fees[0]?.lines).toEqual([
        'Dr 6410 300.00',
        expect.stringMatching(/^Cr 1180-\d+ 300\.00$/),
      ])
      expect(fees[0]?.entryDate).toBe(TODAY)
      expect(await gatewayBalance(tx, w.org.id, w.live.gateway_account_id)).toBe('499700.00')
    }))

  it('posts for a payment queued in Unmatched money in too', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const v = w.transfer('1000.00', {
        to: { customerCode: 'CUS_nobody', accountNumber: '9900000000' },
      })
      await processEvent(w.deps(w.answer(v)), w.org.id, await w.store(v))
      const [t] = await transactionsOf(tx, w.org.id)
      expect(t?.outcome).toBe('queued')
      expect(await entries(w, 'paystack_transaction:fee')).toHaveLength(1)
    }))

  it('waits for the settlement when Verify gave no fee, then posts it once', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const v = await w.paid('500000.00', { feesKobo: null })
      expect(await entries(w, 'paystack_transaction:fee')).toEqual([])
      const s = settlementOf('499700.00')
      const run = await w.pull({
        settlements: [[s]],
        lines: { [s.id]: [[lineOf({ ...v, feesKobo: '30000' })]] },
      })
      expect(run).toMatchObject({ outcome: 'done', stored: 1, flagged: 0 })
      expect(await entries(w, 'paystack_transaction:fee')).toHaveLength(1)
      const [t] = await tx
        .execute<{ fees: string }>(sql`select fees::text as fees
        from paystack_transactions where organization_id = ${w.org.id}`)
        .then((r) => r.rows)
      expect(t?.fees).toBe('300.00')
      expect(await gatewayBalance(tx, w.org.id, w.live.gateway_account_id)).toBe('0.00')
    }))
})

describe('the fee and the books’ start', T, () => {
  const feeLinks = async (w: SettlementsWorld) => {
    const r = await w.tx.execute<{ kind: string }>(sql`select case when entry_id is null
        then 'covered' else 'posted' end as kind
      from posting_links where organization_id = ${w.org.id}
        and source_type = 'paystack_transaction' order by 1`)
    return r.rows.map((x) => x.kind)
  }

  it('is covered when paid on or before the start, and the catch-up posts one paid after it', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx, { started: false })
      await w.paid('1000.00', { paidAt: paidAtOn(daysAgo(2)) })
      await w.paid('2000.00')
      // Before the books start nothing posts.
      expect(await feeLinks(w)).toEqual([])
      await startBooks(tx, w.org, w.victoria.id, { startOn: daysAgo(1) })
      expect(await feeLinks(w)).toEqual(['covered'])
      expect(await runCatchUp(tx, w.org.id, w.victoria.id)).toMatchObject({ outcome: 'finished' })
      expect(await feeLinks(w)).toEqual(['covered', 'posted'])
      const fees = await entries(w, 'paystack_transaction:fee')
      expect(fees).toHaveLength(1)
      expect(fees[0]?.lines[0]).toBe('Dr 6410 300.00')
    }))

  it('posts nothing for money in another currency', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      await w.paid('100.00', { currency: 'USD' })
      expect(await entries(w, 'paystack_transaction:fee')).toEqual([])
    }))

  it('is dated the first open day when the month it was paid is locked', () =>
    withRollback(async (tx) => {
      // Books from two month-ends ago, last month locked; paid on last month's last day.
      const thisMonth = `${TODAY.slice(0, 7)}-01`
      const lastMonthEnd = addDays(thisMonth, -1)
      const startOn = addDays(`${lastMonthEnd.slice(0, 7)}-01`, -1)
      const w = await settlementsWorld(tx, { startOn, lockedThrough: lastMonthEnd })
      await w.paid('1000.00', { paidAt: paidAtOn(lastMonthEnd) })
      const [fee] = await entries(w, 'paystack_transaction:fee')
      expect(fee?.entryDate).toBe(thisMonth)
    }))
})

describe('a settlement that adds up', T, () => {
  it('is stored, its payments linked, posted Dr bank / Cr gateway, and 1180 clears', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const a = await w.paid('500000.00')
      const b = await w.paid('250000.00')
      const s = settlementOf('749400.00', { totalFeesKobo: '60000' })
      const run = await w.pull({
        settlements: [[s]],
        lines: { [s.id]: [[lineOf(a)], [lineOf(b)]] },
      })
      expect(run).toMatchObject({ outcome: 'done', stored: 1, flagged: 0, waiting: 0 })
      const [row] = await settlementsOf(tx, w.org.id)
      expect(row).toMatchObject({
        paystack_id: s.id,
        settled_on: TODAY,
        effective_amount: '749400.00',
        expected: '749400.00',
        difference: '0.00',
        payments: 2,
        check: 'agrees',
      })
      const linked = await tx.execute<{ n: number }>(sql`select count(*)::int as n
        from paystack_transactions where organization_id = ${w.org.id}
          and settlement_id = ${row?.id}`)
      expect(linked.rows[0]?.n).toBe(2)
      const [settled, ...more] = await entries(w, 'paystack_settlement:settled')
      expect(more).toEqual([])
      expect(settled?.lines).toEqual([
        expect.stringMatching(/^Dr 1100-\d+ 749400\.00$/),
        expect.stringMatching(/^Cr 1180-\d+ 749400\.00$/),
      ])
      expect(settled?.rows[0]?.collection_account_id).toBe(w.wema)
      expect(settled?.rows[1]?.collection_account_id).toBe(w.live.gateway_account_id)
      expect(await gatewayBalance(tx, w.org.id, w.live.gateway_account_id)).toBe('0.00')
      const [audit] = await auditsOf(tx, w.org.id, 'finance.paystack.settlement_recorded')
      expect(audit).toMatchObject({ actorUserId: null, actorName: 'System' })
      expect(audit?.metadata).toMatchObject({ check: 'agrees', paid: '749400.00', payments: 2 })
      expect(await auditsOf(tx, w.org.id, 'finance.paystack.settlement_flagged')).toEqual([])
    }))

  it('reads every page of settlements, and a repeat read stores nothing twice', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const a = await w.paid('1000.00')
      const b = await w.paid('2000.00')
      const s1 = settlementOf('700.00', { day: daysAgo(1) })
      const s2 = settlementOf('1700.00')
      const script = {
        settlements: [[s2], [s1]],
        lines: { [s1.id]: [[lineOf(a)]], [s2.id]: [[lineOf(b)]] },
      }
      expect(await w.pull(script)).toMatchObject({ stored: 2 })
      await w.clearWait()
      await tx.execute(sql`update paystack_settlement_pulls set last_tried_at = null`)
      expect(await w.pull(script, { force: true })).toMatchObject({ outcome: 'done', stored: 0 })
      expect(await settlementsOf(tx, w.org.id)).toHaveLength(2)
      expect(await entries(w, 'paystack_settlement:settled')).toHaveLength(2)
    }))

  it('re-reads from 7 days before the last stored settlement', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const a = await w.paid('1000.00')
      const s = settlementOf('700.00', { day: daysAgo(2) })
      await w.pull({ settlements: [[s]], lines: { [s.id]: [[lineOf(a)]] } })
      const t = paystackScript({ settlements: [[]] })
      await w.clearWait()
      await readSettlements(w.pullDeps(t), w.lineage, { force: true })
      const list = t.calls.find((c) => c.method === 'listSettlements')
      expect(list?.args[0]).toMatchObject({ from: daysAgo(9), to: TODAY, page: 1, perPage: 100 })
    }))

  it('keeps no buyer details: references and amounts only', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const a = await w.paid('1000.00')
      const s = settlementOf('700.00')
      await w.pull({ settlements: [[s]], lines: { [s.id]: [[lineOf(a)]] } })
      const r = await tx.execute(sql`select * from paystack_settlements
        where organization_id = ${w.org.id}`)
      const text = JSON.stringify(r.rows)
      expect(text).not.toContain('ADAEZE')
      expect(text).not.toContain('@example.com')
      expect(text).not.toContain(w.adaezeVa.accountNumber)
    }))
})

describe('a settlement that doesn’t add up', T, () => {
  it('is posted at exactly what Paystack paid, flagged, with nothing plugged', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const a = await w.paid('500000.00')
      // ₦2,000 short of the ₦499,700 Vento expected.
      const s = settlementOf('497700.00')
      expect(await w.pull({ settlements: [[s]], lines: { [s.id]: [[lineOf(a)]] } })).toMatchObject({
        stored: 1,
        flagged: 1,
      })
      const [row] = await settlementsOf(tx, w.org.id)
      expect(row).toMatchObject({ check: 'differs', expected: '499700.00', difference: '-2000.00' })
      const [settled] = await entries(w, 'paystack_settlement:settled')
      expect(settled?.lines).toEqual([
        expect.stringMatching(/^Dr 1100-\d+ 497700\.00$/),
        expect.stringMatching(/^Cr 1180-\d+ 497700\.00$/),
      ])
      // The ₦2,000 stays on the gateway: no 7900, no extra 6410.
      const all = (await ledgerOf(tx, w.org.id)).flatMap((e) => e.lines)
      expect(all.some((l) => l.includes(' 7900 '))).toBe(false)
      expect(all.filter((l) => l.includes(' 6410 '))).toEqual(['Dr 6410 300.00'])
      expect(await gatewayBalance(tx, w.org.id, w.live.gateway_account_id)).toBe('2000.00')
      const [flag] = await auditsOf(tx, w.org.id, 'finance.paystack.settlement_flagged')
      expect(flag?.metadata).toMatchObject({ check: 'differs', difference: '-2000.00' })
    }))

  it('flags a deduction Paystack took', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const a = await w.paid('500000.00')
      const s = settlementOf('499700.00', {
        effectiveAmountKobo: '49770000',
        deductionsKobo: '200000',
      })
      await w.pull({ settlements: [[s]], lines: { [s.id]: [[lineOf(a)]] } })
      const [row] = await settlementsOf(tx, w.org.id)
      expect(row).toMatchObject({ check: 'deducted', effective_amount: '497700.00' })
      expect(await gatewayBalance(tx, w.org.id, w.live.gateway_account_id)).toBe('2000.00')
    }))

  it('stores a settlement in another currency without posting it', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const s = settlementOf('100.00', { currency: 'USD' })
      await w.pull({ settlements: [[s]], lines: { [s.id]: [[]] } })
      const [row] = await settlementsOf(tx, w.org.id)
      expect(row?.check).toBe('not_naira')
      expect(await entries(w, 'paystack_settlement:settled')).toEqual([])
    }))

  it('ignores a test-mode payout read on a live account, and failed ones', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const other = settlementOf('100.00', { domain: 'live' })
      const failed = settlementOf('100.00', { status: 'failed' })
      expect(await w.pull({ settlements: [[other, failed]] })).toMatchObject({ stored: 0 })
      expect(await settlementsOf(tx, w.org.id)).toEqual([])
    }))
})

describe('a payment Vento hadn’t heard of', T, () => {
  it('is checked with Paystack first and placed, then the settlement is stored', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const v = w.transfer('500000.00')
      const s = settlementOf('499700.00')
      const run = await w.pull({
        settlements: [[s]],
        lines: { [s.id]: [[lineOf(v)]] },
        verify: [v],
      })
      expect(run).toMatchObject({ stored: 1, placed: 1, flagged: 0 })
      const [t] = await transactionsOf(tx, w.org.id)
      expect(t).toMatchObject({ reference: v.reference, outcome: 'receipted' })
      expect((await settlementsOf(tx, w.org.id))[0]?.check).toBe('agrees')
    }))

  it('keeps the settlement back while Paystack can’t confirm it, then stores it as unknown after 3 days', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const s = settlementOf('700.00', { day: daysAgo(1) })
      const ghost = { reference: 'ghost1', amountKobo: '100000', feesKobo: '30000' }
      const script = { settlements: [[s]], lines: { [s.id]: [[lineOf(ghost)]] } }
      expect(await w.pull(script)).toMatchObject({ stored: 0, waiting: 1 })
      expect(await settlementsOf(tx, w.org.id)).toEqual([])
      await w.clearWait()
      await tx.execute(sql`update paystack_settlement_pulls set last_tried_at = null`)
      expect(await w.pull(script, { deps: { today: daysAgo(-2) } })).toMatchObject({
        stored: 1,
        flagged: 1,
      })
      const [row] = await settlementsOf(tx, w.org.id)
      expect(row).toMatchObject({ check: 'unknown', unknown_references: ['ghost1'] })
      // Still posted at what Paystack paid.
      expect(await entries(w, 'paystack_settlement:settled')).toHaveLength(1)
    }))
})

describe('when Paystack fails', T, () => {
  it('backs off on a 429, keeping nothing half-done, then carries on', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const run = await w.pull({ failList: paystackFailure('limited', 429) })
      expect(run.outcome).toBe('failed')
      const p = await tx.execute<{ failures: number; waits: boolean; last_error: string }>(sql`
        select failures, next_at > now() as waits, last_error from paystack_settlement_pulls
        where organization_id = ${w.org.id}`)
      expect(p.rows[0]).toMatchObject({
        failures: 1,
        waits: true,
        last_error: 'Paystack asked us to slow down.',
      })
      // Not due yet: the next run leaves it.
      expect((await w.pull({ settlements: [[]] })).outcome).toBe('busy')
      expect((await w.pull({ settlements: [[]] }, { force: true })).outcome).toBe('done')
      const after = await tx.execute<{ failures: number }>(sql`select failures
        from paystack_settlement_pulls where organization_id = ${w.org.id}`)
      expect(after.rows[0]?.failures).toBe(0)
    }))

  it('flags the live connection when Paystack refuses the key', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const run = await w.pull({ failList: paystackFailure('rejected', 401) })
      expect(run.outcome).toBe('key_rejected')
      const c = await tx.execute<{ flag: string | null }>(sql`select flag::text as flag
        from paystack_connections where id = ${w.live.id}`)
      expect(c.rows[0]?.flag).toBe('key_rejected')
    }))
})

describe('the books’ start', T, () => {
  it('a settlement on or before the start is inside the openings: stored, not posted', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const s = settlementOf('1000.00', { day: w.startOn })
      await w.pull({ settlements: [[s]], lines: { [s.id]: [[]] } })
      expect(await settlementsOf(tx, w.org.id)).toHaveLength(1)
      expect(await entries(w, 'paystack_settlement:settled')).toEqual([])
      const link = await tx.execute<{ entry_id: string | null }>(sql`select entry_id
        from posting_links where organization_id = ${w.org.id}
          and source_type = 'paystack_settlement'`)
      expect(link.rows).toEqual([{ entry_id: null }])
    }))
})

describe('the accounts read', T, () => {
  it('lists the live lineage, read longest ago first', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const due = await lineagesDue(tx, { liveKeys: false, limit: 30, organizationId: w.org.id })
      expect(due).toEqual([w.lineage])
      expect(
        await lineagesDue(tx, { liveKeys: true, limit: 30, organizationId: w.org.id }),
      ).toEqual([])
    }))
})
