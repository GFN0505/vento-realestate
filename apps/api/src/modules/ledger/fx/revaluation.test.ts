import {
  fxDayText,
  nothingToRevalueMessage,
  rateMissingMessage,
  revaluationPostedNotice,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { auditEvents } from '@/db/schema'
import { withRollback } from '@/test/db'
import { ledgerOf } from '../posting.test-world'
import { revaluationLines, runFacts } from '../sources/fx-revaluation'
import {
  accountBalance,
  inputsOf,
  ON,
  type RevaluationWorld,
  revaluationWorld,
} from './revaluation.test-world'

// Revaluation's golden figures (Finance slice 7 plan §9 "Revaluation, golden figures", "No rate",
// "Second run"; decision 0078): £12,600 carried at ₦24,696,000 and ₦1,975 at the month-end posts
// Dr the GBP account ₦189,000.00 (currency amount 0, the rate copied) and Cr 7110, with every
// input stored, the entry rebuilt from them alone, and 2200 never revalued.

const T = { timeout: 120_000 }

const reason = (e: unknown) => (e as { data?: { reason?: string } }).data?.reason ?? String(e)
const refusedWith = (p: Promise<unknown>) =>
  p.then(
    () => ({ reason: 'ok', message: '' }),
    (e: { message?: string }) => ({ reason: reason(e), message: e.message ?? '' }),
  )

/** Chidi's GBP sale at ₦1,960 and £12,600 received at that rate into Wema GBP. */
async function gbpReceived(tx: DbOrTx) {
  const w = await revaluationWorld(tx)
  const sale = await w.offer('A-03', w.chidi.id, { fx: { rate: '1960' } })
  await w.record(w.tunde.user, sale, '12600.00', w.gbp('1960'))
  return { w, sale }
}

const runCount = async (tx: DbOrTx, w: RevaluationWorld) => {
  const { rows } = await tx.execute<{ n: number }>(sql`select count(*)::int as n
    from fx_revaluations where organization_id = ${w.org.id}`)
  return rows[0]?.n ?? -1
}

describe('the golden revaluation', T, () => {
  it('posts Dr the GBP account ₦189,000.00 at ₦1,975 and Cr 7110, storing every input', () =>
    withRollback(async (tx) => {
      const { w } = await gbpReceived(tx)
      const rateId = await w.rate('1975')
      const seen = await w.preview()
      expect(seen).toMatchObject({
        kind: 'month_end',
        blocked: null,
        message: null,
        changed: 1,
        net: '189000.00',
        totals: [{ currency: 'GBP', net: '189000.00' }],
        offsetAccount: '7110 FX gains and losses: unrealised',
      })
      expect(seen.units).toEqual([
        expect.objectContaining({
          accountId: w.gbpAccount,
          currency: 'GBP',
          sale: null,
          balance: '12600.00',
          carryingNgn: '24696000.00',
          newNgn: '24885000.00',
          difference: '189000.00',
          settled: false,
        }),
      ])
      const out = await w.revalue()
      expect(out.notice).toBe(revaluationPostedNotice('month_end', ON, out.run.number, '189000.00'))
      expect(out.run).toMatchObject({ kind: 'month_end', on: ON, changed: 1, net: '189000.00' })
      const entry = (await ledgerOf(tx, w.org.id, w.victoria.id)).find(
        (e) => e.key === 'fx_revaluation:posted',
      )
      expect(entry?.entryDate).toBe(ON)
      expect(entry?.postedBy).toBe(w.tunde.user.id)
      expect(
        entry?.rows.map((r) => [r.debit, r.credit, r.currency, r.currency_amount, r.fx_rate]),
      ).toEqual([
        ['189000.00', '0.00', 'GBP', '0.00', '1975.000000'],
        ['0.00', '189000.00', 'NGN', '-189000.00', null],
      ])
      expect(entry?.rows.map((r) => r.collection_account_id)).toEqual([w.vgGbp, null])
      const [input] = await inputsOf(tx, w.org.id, out.run.id)
      expect(input).toMatchObject({
        account_id: w.gbpAccount,
        collection_account_id: w.vgGbp,
        subscription_id: null,
        currency_balance: '12600.00',
        carrying_ngn: '24696000.00',
        fx_rate: '1975.000000',
        fx_rate_source: 'cbn_official',
        fx_rate_date: ON,
        new_ngn: '24885000.00',
        difference_ngn: '189000.00',
      })
      expect(out.run.rates).toEqual([expect.objectContaining({ id: rateId, rate: '1975.000000' })])
    }))

  it('balances, and rebuilds from its inputs alone to what posted', () =>
    withRollback(async (tx) => {
      const { w } = await gbpReceived(tx)
      await w.rate('1975')
      const out = await w.revalue()
      const lines = revaluationLines(await runFacts(tx, w.org.id, out.run.id))
      const { rows } = await tx.execute<{ debit: string; credit: string; account_id: string }>(sql`
        select debit::text, credit::text, account_id from journal_lines
        where organization_id = ${w.org.id} and entry_id = ${out.run.entryId} order by position`)
      const debits = rows.reduce((t, r) => t + Number(r.debit) * 100, 0)
      const credits = rows.reduce((t, r) => t + Number(r.credit) * 100, 0)
      expect(debits).toBe(credits)
      expect(lines.map((l) => [l.side, l.ngn, l.currency, l.amount])).toEqual([
        ['debit', '189000.00', 'GBP', '0'],
        ['credit', '189000.00', 'NGN', '189000.00'],
      ])
      expect(rows.map((r) => r.account_id)).toEqual([w.gbpAccount, w.unrealised])
    }))

  it('never revalues buyer money held (2200), and lists it as never revalued', () =>
    withRollback(async (tx) => {
      const { w } = await gbpReceived(tx)
      await w.rate('1975')
      const seen = await w.preview()
      expect(seen.units.map((u) => u.accountId)).not.toContain(w.held)
      expect(seen.neverRevalued.slice(0, 2)).toEqual(['Buyer money held', 'Buyer charges held'])
      await w.revalue()
      expect(await accountBalance(tx, w, w.held)).toEqual({
        ngn: '-24696000.00',
        amount: '-12600.00',
      })
    }))

  it('audits the run with its company, date, entry, rate and net', () =>
    withRollback(async (tx) => {
      const { w } = await gbpReceived(tx)
      await w.rate('1975')
      const out = await w.revalue()
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'finance.revaluation.posted'),
          ),
        )
      expect(event).toMatchObject({ targetType: 'entity', targetId: w.victoria.id })
      expect(event?.metadata).toMatchObject({
        revaluationId: out.run.id,
        entryNumber: out.run.number,
        kind: 'month_end',
        revaluedOn: ON,
        changed: 1,
        net: '189000.00',
        currencies: [
          {
            currency: 'GBP',
            rate: '1975.000000',
            source: 'cbn_official',
            date: ON,
            net: '189000.00',
          },
        ],
      })
    }))
})

describe('no closing rate', T, () => {
  it('refuses with the words and writes nothing', () =>
    withRollback(async (tx) => {
      const { w } = await gbpReceived(tx)
      const seen = await w.preview()
      expect(seen.blocked).toBe('rate_missing')
      expect(seen.message).toBe(rateMissingMessage('GBP', ON))
      expect(seen.rates).toEqual([
        expect.objectContaining({ currency: 'GBP', chosen: null, missing: true }),
      ])
      const e = await refusedWith(w.revalue())
      expect(e).toEqual({ reason: 'rate_missing', message: rateMissingMessage('GBP', ON) })
      expect(await runCount(tx, w)).toBe(0)
    }))

  it('treats a rate 8 days old as none, and 7 days old as the closing rate', () =>
    withRollback(async (tx) => {
      const { w } = await gbpReceived(tx)
      const { addDays } = await import('@vento/shared')
      await w.rate('1970', { date: addDays(ON, -8) })
      expect((await w.preview()).blocked).toBe('rate_missing')
      await w.rate('1975', { date: addDays(ON, -7) })
      const seen = await w.preview()
      expect(seen.blocked).toBeNull()
      expect(seen.rates[0]?.chosen?.label).toContain(fxDayText(addDays(ON, -7)))
    }))
})

describe('a second run for the same date', T, () => {
  it('posts only the difference of money received after the first', () =>
    withRollback(async (tx) => {
      const { w, sale } = await gbpReceived(tx)
      await w.rate('1975')
      await w.revalue()
      await w.record(w.tunde.user, sale, '100.00', w.gbp('1960'))
      const seen = await w.preview()
      expect(seen.units[0]).toMatchObject({
        balance: '12700.00',
        carryingNgn: '25081000.00',
        newNgn: '25082500.00',
        difference: '1500.00',
      })
      expect(seen.rates[0]?.usedByLastRun).toBe(true)
      const second = await w.revalue()
      expect(second.run.net).toBe('1500.00')
      expect(await accountBalance(tx, w, w.gbpAccount)).toEqual({
        ngn: '25082500.00',
        amount: '12700.00',
      })
      expect(await runCount(tx, w)).toBe(2)
    }))

  it('says nothing to revalue and writes no run when nothing changed', () =>
    withRollback(async (tx) => {
      const { w } = await gbpReceived(tx)
      await w.rate('1975')
      await w.revalue()
      const seen = await w.preview()
      expect(seen).toMatchObject({ blocked: 'nothing', changed: 0 })
      expect(seen.message).toBe(nothingToRevalueMessage(ON))
      expect(seen.runs).toHaveLength(1)
      expect(await refusedWith(w.revalue())).toEqual({
        reason: 'nothing_to_revalue',
        message: nothingToRevalueMessage(ON),
      })
      expect(await runCount(tx, w)).toBe(1)
    }))

  it('posts the difference between a withdrawn rate and the one added again, keeping both runs', () =>
    withRollback(async (tx) => {
      const { w } = await gbpReceived(tx)
      const wrong = await w.rate('1957')
      const first = await w.revalue()
      expect(first.run.net).toBe('-37800.00')
      await tx.execute(sql`update fx_rates set withdrawn_at = now(),
        withdrawn_by_user_id = ${w.org.owner.id}, withdraw_reason = 'Typed 1,957 for 1,975'
        where id = ${wrong}`)
      const right = await w.rate('1975')
      const seen = await w.preview()
      expect(seen.rates[0]).toMatchObject({ chosen: { id: right }, usedByLastRun: false })
      const second = await w.revalue()
      expect(second.run.net).toBe('226800.00')
      expect(await accountBalance(tx, w, w.gbpAccount)).toEqual({
        ngn: '24885000.00',
        amount: '12600.00',
      })
      expect((await w.preview()).runs.map((r) => r.id)).toEqual([second.run.id, first.run.id])
    }))

  it('keeps a picked rate on the next preview, and refuses a stale digest', () =>
    withRollback(async (tx) => {
      const { w, sale } = await gbpReceived(tx)
      await w.rate('1975')
      const bank = await w.rate('1980', { source: 'bank' })
      const picked = await w.preview({ rates: [{ currency: 'GBP', rateId: bank }] })
      expect(picked.net).toBe('252000.00')
      await w.record(w.tunde.user, sale, '100.00', w.gbp('1960'))
      const { postRevaluation } = await import('./post-run')
      const stale = await refusedWith(
        postRevaluation(
          w.ctx,
          {
            entityId: w.victoria.id,
            on: ON,
            rates: [{ currency: 'GBP', rateId: bank }],
            digest: picked.digest,
          },
          ON,
        ),
      )
      expect(stale.reason).toBe('revaluation_changed')
      const posted = await w.revalue({ rates: [{ currency: 'GBP', rateId: bank }] })
      expect(posted.run.rates[0]?.id).toBe(bank)
      // The next look keeps the run's rate, not the offered CBN one.
      expect((await w.preview()).rates[0]).toMatchObject({
        chosen: { id: bank },
        usedByLastRun: true,
      })
    }))
})

describe('the date', T, () => {
  it('refuses a day that is neither a month-end nor the start, and a rate not offered', () =>
    withRollback(async (tx) => {
      const { w } = await gbpReceived(tx)
      const other = await w.rate('1500', { currency: 'USD' })
      const { addDays } = await import('@vento/shared')
      const notMonthEnd = await w.preview({ on: addDays(ON, -1) }).catch((e) => e)
      expect(reason(notMonthEnd)).toBe('not_revaluable_date')
      const wrong = await w.preview({ rates: [{ currency: 'GBP', rateId: other }] }).catch((e) => e)
      expect(reason(wrong)).toBe('rate_not_offered')
    }))
})
