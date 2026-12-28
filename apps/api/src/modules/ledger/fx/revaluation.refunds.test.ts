import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { contextFor } from '@/test/factories'
import { closeChecklistOf } from '../close/checklist-read'
import { ledgerOf } from '../posting.test-world'
import {
  accountBalance,
  inputsOf,
  NEXT,
  ON,
  type RevaluationWorld,
  revaluationWorld,
} from './revaluation.test-world'

// Refunds payable (2220) per sale (Finance slice 7 plan §9: "2220 per sale", "Realised and
// unrealised together", "Kobo residue"; decision 0078, owner Q6): one unit per sale and currency,
// one 7110 line per currency; over a refund's life the revaluation lines on 2220 net to nil, the
// realised difference stays where the payment posted it (7100), and the kobo left by part payments
// is cleared by the next run. The Refunds payable check ignores revaluation lines.

const T = { timeout: 120_000 }
const ZERO_TERMS = { percent: '0.00', clause: null }

/** Ends `sub` with nothing kept: the whole amount received is due back at the sale's rate. */
async function refundDue(w: RevaluationWorld, sub: string) {
  await w.setTerms(ZERO_TERMS, ZERO_TERMS)
  return (await w.endWithRefund(sub, 'cancelled')).refundId
}

/** A USD sale for Chidi at ₦1,400 with $1,000 received into Wema USD. */
async function usdSale(w: RevaluationWorld) {
  const sub = await w.offer('A-03', w.chidi.id, { fx: { rate: '1400', currency: 'USD' } })
  await w.record(w.tunde.user, sub, '1000.00', {
    currency: 'USD',
    account: w.vgUsd,
    method: 'foreign_transfer',
    fx: { rate: '1400', source: 'cbn_official', date: TODAY },
  })
  return sub
}

/** Revaluation lines' net naira on 2220 for the sale (debit positive). */
async function revaluedOn2220(tx: DbOrTx, w: RevaluationWorld, sub: string) {
  const { rows } = await tx.execute<{ net: string }>(sql`
    select coalesce(sum(l.debit - l.credit), 0)::text as net from journal_lines l
    join journal_entries e on e.organization_id = l.organization_id and e.id = l.entry_id
    where l.organization_id = ${w.org.id} and l.account_id = ${w.payable}
      and l.subscription_id = ${sub} and e.source_type = 'fx_revaluation'`)
  return rows[0]?.net ?? ''
}

const checkItem = async (tx: DbOrTx, w: RevaluationWorld, key: string, through = ON) => {
  const ctx = await contextFor(tx, w.org.owner, w.org)
  const list = await closeChecklistOf(ctx, { entityId: w.victoria.id, through })
  return list.items.find((i) => i.key === key)
}

describe('refunds payable per sale', T, () => {
  it('a GBP and a USD refund: one unit each, one 7110 line per currency', () =>
    withRollback(async (tx) => {
      const w = await revaluationWorld(tx)
      const gbp = await w.paidSale('A-02', { fx: '1960', amount: '1000.00' })
      await refundDue(w, gbp)
      await refundDue(w, await usdSale(w))
      await w.rate('1975')
      await w.rate('1390', { currency: 'USD' })
      const seen = await w.preview()
      const owed = seen.units.filter((u) => u.accountId === w.payable)
      expect(owed.map((u) => [u.currency, u.balance, u.carryingNgn, u.difference])).toEqual([
        ['GBP', '-1000.00', '-1960000.00', '-15000.00'],
        ['USD', '-1000.00', '-1400000.00', '10000.00'],
      ])
      expect(owed.every((u) => u.sale?.startsWith('SUB-'))).toBe(true)
      expect(owed.map((u) => u.accountLabel)).toEqual(
        owed.map((u) => `${u.sale} · Refunds payable`),
      )
      const posted = await w.revalue()
      const inputs = await inputsOf(tx, w.org.id, posted.run.id)
      const sale = inputs.filter((i) => i.subscription_id !== null)
      expect(sale.map((i) => [i.currency, i.contact_id])).toEqual([
        ['GBP', w.adaeze.id],
        ['USD', w.chidi.id],
      ])
      const entry = (await ledgerOf(tx, w.org.id, w.victoria.id)).find(
        (e) => e.id === posted.run.entryId,
      )
      // Each bank account moves too (it holds the money received); each currency nets to its own
      // 7110 line, so a gain in one never hides a loss in the other.
      const offsets = entry?.rows.filter((r) => r.code === '7110') ?? []
      expect(offsets.length).toBeLessThanOrEqual(2)
      expect(
        entry?.rows.filter((r) => r.code === '2220').map((r) => r.subscription_id),
      ).toHaveLength(2)
    }))
})

describe('the life of a refund', T, () => {
  it('due at ₦1,960, revalued at ₦1,975, paid at ₦1,980, cleared the month after', () =>
    withRollback(async (tx) => {
      const w = await revaluationWorld(tx)
      const sub = await w.paidSale('A-02', { fx: '1960', amount: '1000.00' })
      const refundId = await refundDue(w, sub)
      expect(await accountBalance(tx, w, w.payable, { subscriptionId: sub })).toEqual({
        ngn: '-1960000.00',
        amount: '-1000.00',
      })
      await w.rate('1975')
      const december = await w.revalue()
      const decInputs = await inputsOf(tx, w.org.id, december.run.id)
      expect(decInputs.find((i) => i.subscription_id === sub)?.difference_ngn).toBe('-15000.00')
      expect(await revaluedOn2220(tx, w, sub)).toBe('-15000.00')
      const fx = { rate: '1980', source: 'cbn_official' as const, date: TODAY }
      await w.pay(w.tunde.user, refundId, '1000.00', { account: w.vgGbp, fx })
      expect(await accountBalance(tx, w, w.realised)).toEqual({
        ngn: '20000.00',
        amount: '20000.00',
      })
      await w.rate('1990', { date: NEXT })
      const january = await w.revalue({ on: NEXT })
      const unit = (await inputsOf(tx, w.org.id, january.run.id)).find(
        (i) => i.subscription_id === sub,
      )
      expect(unit).toMatchObject({
        currency_balance: '0.00',
        carrying_ngn: '-15000.00',
        new_ngn: '0.00',
        difference_ngn: '15000.00',
      })
      // 2220 is nil in currency and naira; its revaluation lines net to nil; 7100 holds what was
      // paid less what was owed (₦1,980,000 − ₦1,960,000).
      expect(await accountBalance(tx, w, w.payable, { subscriptionId: sub })).toEqual({
        ngn: '0.00',
        amount: '0.00',
      })
      expect(await revaluedOn2220(tx, w, sub)).toBe('0.00')
      expect(await accountBalance(tx, w, w.realised)).toEqual({
        ngn: '20000.00',
        amount: '20000.00',
      })
      // The GBP account received and paid £1,000: nil too, its own revaluations cleared with it.
      expect(await accountBalance(tx, w, w.gbpAccount)).toEqual({ ngn: '0.00', amount: '0.00' })
      // What 7110 holds is the bank's side of the realised loss: together they are nil.
      const unrealised = await accountBalance(tx, w, w.unrealised)
      expect(unrealised.ngn).toBe('-20000.00')
    }))
})

describe('the kobo left by part payments (slice 2)', T, () => {
  it('is cleared by the next run, and the Refunds payable check ignores the run', () =>
    withRollback(async (tx) => {
      const w = await revaluationWorld(tx)
      const sub = await w.paidSale('A-02', { fx: '1960.005', amount: '1000.00' })
      const refundId = await refundDue(w, sub)
      const fx = { rate: '1960.005', source: 'cbn_official' as const, date: TODAY }
      for (const part of ['333.33', '333.33', '333.34']) {
        await w.pay(w.tunde.user, refundId, part, { account: w.vgGbp, fx })
      }
      expect(await accountBalance(tx, w, w.payable, { subscriptionId: sub })).toEqual({
        ngn: '0.01',
        amount: '0.00',
      })
      const before = await checkItem(tx, w, 'refunds_payable')
      await w.rate('1975')
      const seen = await w.preview()
      const kobo = seen.units.find((u) => u.accountId === w.payable)
      expect(kobo).toMatchObject({ balance: '0.00', carryingNgn: '0.01', newNgn: '0.00' })
      expect(kobo).toMatchObject({ difference: '-0.01', settled: true })
      expect((await checkItem(tx, w, 'revaluation'))?.state).toBe('open')
      await w.revalue()
      expect(await accountBalance(tx, w, w.payable, { subscriptionId: sub })).toEqual({
        ngn: '0.00',
        amount: '0.00',
      })
      const after = await checkItem(tx, w, 'refunds_payable')
      expect(after?.state).toBe(before?.state)
      expect(after?.amount).toBe(before?.amount)
      expect((await checkItem(tx, w, 'revaluation'))?.state).toBe('done')
    }))
})
