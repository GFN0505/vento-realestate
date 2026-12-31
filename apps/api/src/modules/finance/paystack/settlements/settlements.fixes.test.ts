import { addDays, setOpeningLineInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { decide } from '@/approvals/engine'
import { approvalPlugins } from '@/approvals/registry'
import type { PaystackGateway } from '@/integrations/paystack/gateway'
import { paystackFailure, paystackOk } from '@/integrations/paystack/scripted'
import { getBooks, updateBooks } from '@/modules/ledger/books-settings'
import { runCatchUp } from '@/modules/ledger/catch-up/run'
import { PAYSTACK_CLEARING_CHECK } from '@/modules/ledger/close/checklist/paystack'
import { bankChild, S } from '@/modules/ledger/openings/books-start.test-world'
import { balanceWithEquity, getOpenings, setOpeningLine } from '@/modules/ledger/openings/draft'
import { sendOpenings } from '@/modules/ledger/openings/send'
import { ledgerOf } from '@/modules/ledger/posting.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { ledgerReady } from '@/test/factories'
import { processEvent } from '../money/events'
import { paidAtOn, transactionsOf } from '../money/money.test-world'
import { pullBackoffMinutes, readSettlements } from './pull'
import { askForSettlements } from './read-now'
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

// Finance slice 13 PR 1's review fixes: test money never read where live keys are on, a payment
// confirmed after its settlement was stored `unknown`, Paystack's unsettled balance typed in the
// opening balances, one bad settlement never holding up the rest, Verify paced and an outage
// stopping the run, a run's lease its own, and full pages read on without Paystack's meta.

const T = { timeout: 120_000 }

const entries = async (w: SettlementsWorld, key: string) =>
  (await ledgerOf(w.tx, w.org.id)).filter((e) => e.key === key)

const scopeOf = (w: SettlementsWorld, from: string, through: string) => ({
  organizationId: w.org.id,
  entityId: w.victoria.id,
  companyName: 'Victoria Gardens Dev. Ltd',
  span: { from, through, label: 'December 2026' },
  startOn: w.startOn,
  viewer: w.ctx.tunde.member,
})

describe('live keys on', T, () => {
  it('never reads a test-mode account, by the job or by Read settlements now', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      expect(w.lineage.mode).toBe('test')
      const a = await w.paid('500000.00')
      const s = settlementOf('499700.00')
      const script = paystackScript({ settlements: [[s]], lines: { [s.id]: [[lineOf(a)]] } })
      const run = await readSettlements(w.pullDeps(script, { liveKeys: true }), w.lineage)
      expect(run).toMatchObject({ outcome: 'no_connection', stored: 0 })
      expect(script.calls).toEqual([])
      expect(await settlementsOf(tx, w.org.id)).toEqual([])
      const input = { entityId: w.victoria.id }
      await expect(askForSettlements(w.ctx.tunde, input, { liveKeys: true })).rejects.toMatchObject(
        { code: 'CONFLICT' },
      )
      await expect(askForSettlements(w.ctx.tunde, input, { liveKeys: false })).resolves.toEqual(
        w.lineage,
      )
    }))
})

describe('a payment confirmed after its settlement was stored unknown', T, () => {
  it('is linked to it as it settles, its fee filled from the line and posted, and 1180 clears', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const late = w.transfer('500000.00', { feesKobo: null })
      const s = settlementOf('499700.00', { day: daysAgo(4) })
      const line = lineOf({ ...late, feesKobo: '30000' })
      // Paystack can't confirm it for 3 days: stored unknown, posted at what Paystack paid.
      const stored = await w.pull({ settlements: [[s]], lines: { [s.id]: [[line]] } })
      expect(stored).toMatchObject({ stored: 1, flagged: 1 })
      const [row] = await settlementsOf(tx, w.org.id)
      expect(row).toMatchObject({ check: 'unknown', unknown_references: [late.reference] })
      const kept = await tx.execute<{ reference: string; fees: string }>(sql`select reference,
          fees::text as fees from paystack_settlement_references
        where organization_id = ${w.org.id} and settlement_id = ${row?.id}`)
      expect(kept.rows).toEqual([{ reference: late.reference, fees: '300.00' }])
      // Paystack paid 499,700 out of a payment Vento had no record of: 1180 is short.
      expect(await gatewayBalance(tx, w.org.id, w.live.gateway_account_id)).toBe('-499700.00')
      // Then Paystack confirms it (Verify without a fee): linked, fee from the line, posted.
      expect(await processEvent(w.deps(w.answer(late)), w.org.id, await w.store(late))).toBe(
        'verified',
      )
      const [t] = await transactionsOf(tx, w.org.id)
      const linked = await tx.execute<{ settlement_id: string | null; fees: string | null }>(sql`
        select settlement_id, fees::text as fees from paystack_transactions where id = ${t?.id}`)
      expect(linked.rows[0]).toEqual({ settlement_id: row?.id, fees: '300.00' })
      expect(await entries(w, 'paystack_transaction:fee')).toHaveLength(1)
      expect(await gatewayBalance(tx, w.org.id, w.live.gateway_account_id)).toBe('0.00')
      const check = await PAYSTACK_CLEARING_CHECK.run(tx, scopeOf(w, w.startOn, TODAY))
      expect(check).toMatchObject({ amount: '0.00', count: 0 })
    }))

  it('keeps every reference of a settlement, not only the first 20', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const s = settlementOf('25.00', { day: daysAgo(4) })
      const lines = Array.from({ length: 25 }, (_, n) =>
        lineOf({ reference: `ghost-${n}`, amountKobo: '100', feesKobo: '0' }),
      )
      await w.pull({ settlements: [[s]], lines: { [s.id]: [lines] } })
      const [row] = await settlementsOf(tx, w.org.id)
      expect(row?.unknown_references).toHaveLength(20)
      const kept = await tx.execute<{ n: number }>(sql`select count(*)::int as n
        from paystack_settlement_references where settlement_id = ${row?.id}`)
      expect(kept.rows[0]?.n).toBe(25)
    }))
})

describe('Paystack’s unsettled balance at the books’ start', T, () => {
  it('is typed on the gateway’s 1180 child, settled after the start, and clearing is done', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx, { started: false })
      // Books from the last month-end; paid the day before it, settled after it.
      const start = S
      const before = await w.paid('500000.00', { paidAt: paidAtOn(addDays(S, -1)) })
      await ledgerReady(tx, w.org)
      const entityId = w.victoria.id
      const books = await getBooks(w.ctx.owner, entityId)
      await updateBooks(w.ctx.owner, { entityId, version: books.version, ledgerStartOn: start })
      const gateway = await bankChild(tx, w.org, w.live.gateway_account_id)
      // What Paystack owed at the start (charged less its fee), typed like any opening balance.
      let round = await getOpenings(w.ctx.tunde, entityId)
      round = await setOpeningLine(
        w.ctx.tunde,
        setOpeningLineInput.parse({
          entityId,
          version: round.version,
          line: { accountId: gateway, side: 'debit', amount: '499700.00' },
        }),
      )
      expect(round.typed).toMatchObject([{ accountId: gateway, amount: '499700.00' }])
      round = await balanceWithEquity(w.ctx.tunde, { entityId, version: round.version })
      const sent = await sendOpenings(w.ctx.tunde, {
        entityId,
        version: round.version,
        note: 'From the old books',
      })
      const requestId = sent.round.sent?.requestId
      if (!requestId) throw new Error('expected a request')
      await decide(w.ctx.owner, { requestId, decision: 'approve' }, approvalPlugins())
      await runCatchUp(tx, w.org.id, entityId)
      // The opening line sits on the gateway's own account, so clearing agrees at the start.
      const opening = await tx.execute<{ collection_account_id: string | null }>(sql`
        select a.collection_account_id from journal_lines l
        join journal_entries e on e.organization_id = l.organization_id and e.id = l.entry_id
        join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
        where l.organization_id = ${w.org.id} and e.source_type = 'opening_balance'
          and l.account_id = ${gateway}`)
      expect(opening.rows).toEqual([{ collection_account_id: w.live.gateway_account_id }])
      expect(await gatewayBalance(tx, w.org.id, w.live.gateway_account_id)).toBe('499700.00')
      expect(await PAYSTACK_CLEARING_CHECK.run(tx, scopeOf(w, start, start))).toMatchObject({
        state: 'done',
      })
      // Paystack pays it out after the start: posted at what it paid, and 1180 clears.
      const s = settlementOf('499700.00')
      await w.pull({ settlements: [[s]], lines: { [s.id]: [[lineOf(before)]] } })
      expect((await settlementsOf(tx, w.org.id))[0]?.check).toBe('agrees')
      expect(await gatewayBalance(tx, w.org.id, w.live.gateway_account_id)).toBe('0.00')
      expect(await PAYSTACK_CLEARING_CHECK.run(tx, scopeOf(w, start, TODAY))).toMatchObject({
        state: 'done',
        amount: '0.00',
      })
    }))
})

describe('one settlement that can’t be read', T, () => {
  it('is left for later while the rest of the account is stored', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const a = await w.paid('500000.00')
      const bad = settlementOf('1.00', { day: daysAgo(2) })
      const good = settlementOf('499700.00')
      const script = paystackScript({
        settlements: [[bad, good]],
        lines: { [good.id]: [[lineOf(a)]] },
      })
      const inner = script.bind
      script.bind = (key) => {
        const g = inner(key)
        return {
          ...g,
          listSettlementTransactions: async (
            id: string,
            input: { page: number; perPage: number },
          ) =>
            id === bad.id
              ? paystackFailure('refused', 400)
              : g.listSettlementTransactions(id, input),
        } as PaystackGateway
      }
      const run = await readSettlements(w.pullDeps(script), w.lineage)
      expect(run).toMatchObject({ outcome: 'done', stored: 1 })
      expect((await settlementsOf(tx, w.org.id)).map((s) => s.paystack_id)).toEqual([good.id])
      const pull = await tx.execute<{ failures: number; last_error: string | null }>(sql`
        select failures, last_error from paystack_settlement_pulls
        where organization_id = ${w.org.id}`)
      expect(pull.rows[0]).toEqual({
        failures: 0,
        last_error: "1 settlement couldn't be read; tried again next run.",
      })
    }))
})

describe('Verify inside a read', T, () => {
  it('is paced, and a Paystack outage stops the run instead of storing the settlement unknown', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const v = w.transfer('500000.00')
      const s = settlementOf('499700.00', { day: daysAgo(4) })
      const sleeps: number[] = []
      const script = paystackScript({ settlements: [[s]], lines: { [s.id]: [[lineOf(v)]] } })
      const inner = script.bind
      script.bind = (key) => {
        const g = inner(key)
        return {
          ...g,
          verifyTransaction: async () => paystackFailure('unavailable', 503),
        } as PaystackGateway
      }
      const deps = w.pullDeps(script, {
        sleep: async (ms: number) => {
          sleeps.push(ms)
        },
      })
      const run = await readSettlements(deps, w.lineage)
      expect(run).toMatchObject({ outcome: 'failed', stored: 0 })
      expect(await settlementsOf(tx, w.org.id)).toEqual([])
      // list, its lines, then Verify: each after the gap.
      expect(sleeps).toEqual([200, 200])
      const pull = await tx.execute<{ failures: number; waits: boolean }>(sql`
        select failures, next_at > now() as waits from paystack_settlement_pulls
        where organization_id = ${w.org.id}`)
      expect(pull.rows[0]).toEqual({ failures: 1, waits: true })
    }))
})

describe('the lease', T, () => {
  it('is the run’s own: a run whose lease was taken over writes nothing about how it went', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const script = paystackScript({ settlements: [[]] })
      const inner = script.bind
      script.bind = (key) => {
        const g = inner(key)
        return {
          ...g,
          listSettlements: async () => {
            // Another server takes the lineage over mid-run (as if this lease had lapsed).
            await tx.execute(sql`update paystack_settlement_pulls
              set lease_token = gen_random_uuid(), lease_until = now() + interval '10 minutes'
              where organization_id = ${w.org.id}`)
            return paystackFailure('limited', 429) as Awaited<ReturnType<typeof g.listSettlements>>
          },
        } as PaystackGateway
      }
      expect((await readSettlements(w.pullDeps(script), w.lineage)).outcome).toBe('failed')
      const pull = await tx.execute<{ failures: number; held: boolean }>(sql`select failures,
          lease_until > now() as held from paystack_settlement_pulls
        where organization_id = ${w.org.id}`)
      expect(pull.rows[0]).toEqual({ failures: 0, held: true })
    }))

  it('backs off by the one rule', () => {
    expect([1, 2, 3, 6, 7, 40].map(pullBackoffMinutes)).toEqual([1, 2, 4, 32, 60, 60])
  })
})

describe('pages', T, () => {
  it('reads on while a page is full, without Paystack’s meta, and stops at an empty one', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const full = Array.from({ length: 100 }, () => settlementOf('1.00', { domain: 'live' }))
      const script = paystackScript({ settlements: [full, full] })
      const inner = script.bind
      script.bind = (key) => {
        const g = inner(key)
        return {
          ...g,
          listSettlements: async (input: Parameters<PaystackGateway['listSettlements']>[0]) => {
            const r = await g.listSettlements(input)
            return r.ok ? paystackOk({ ...r.data, pageCount: null }) : r
          },
        } as PaystackGateway
      }
      await readSettlements(w.pullDeps(script), w.lineage)
      const pages = script.calls
        .filter((c) => c.method === 'listSettlements')
        .map((c) => (c.args[0] as { page: number }).page)
      expect(pages).toEqual([1, 2, 3])
    }))
})
