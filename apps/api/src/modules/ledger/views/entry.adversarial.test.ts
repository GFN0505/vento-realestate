import { Decimal } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { withRollback } from '@/test/db'
import { clientAs } from '@/test/router-client'
import { cr, DAY, dr, ledgerWorld, type TestLine, writeEntry } from '../ledger.test-world'
import { viewsWorld } from './views.test-world'

// Adversarial cases for one entry (Finance slice 4 plan §9): exact money with foreign lines,
// records deleted or archived behind the books, and "posted together" claims.

const TIMEOUT = { timeout: 120_000 }

const foreign = (
  accountId: string,
  side: 'debit' | 'credit',
  currency: 'GBP' | 'USD' | 'EUR',
  amount: string,
  rate: string,
): TestLine => {
  const ngn = new Decimal(amount).times(rate).toFixed(2, Decimal.ROUND_HALF_UP)
  const base = side === 'debit' ? dr(accountId, ngn) : cr(accountId, ngn)
  return {
    ...base,
    currency,
    currencyAmount: side === 'debit' ? amount : `-${amount}`,
    fxRate: rate,
    fxRateSource: 'cbn_official',
    fxRateDate: DAY,
  }
}

/** Raw changes behind the guards (test DB only). */
async function raw(tx: DbOrTx, ...statements: ReturnType<typeof sql>[]) {
  await tx.execute(sql`set local session_replication_role = replica`)
  for (const s of statements) await tx.execute(s)
  await tx.execute(sql`set local session_replication_role = origin`)
}

describe('entry money', TIMEOUT, () => {
  it('sums several currencies exactly, each in its own money, A to Z, with no float drift', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const a = await w.accountId('1240')
      const b = await w.accountId('3200')
      const lines = [
        foreign(a, 'debit', 'USD', '0.10', '1500.333333'),
        foreign(a, 'debit', 'USD', '0.20', '1500.333333'),
        foreign(a, 'debit', 'GBP', '0.01', '1960.500000'),
        foreign(a, 'debit', 'EUR', '1234567.89', '1700.123456'),
      ]
      const total = lines.reduce((s, l) => s.plus(l.debit ?? 0), new Decimal(0)).toFixed(2)
      const entry = await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        lines: [...lines, cr(b, total)],
      })
      const j = clientAs(tx, w.org.owner).client.accounting.journals
      const got = await j.get({ id: entry.id })
      expect(got.totals).toEqual({ debits: total, credits: total })
      expect(got.totalNgn).toBe(total)
      expect(got.foreign).toEqual([
        { currency: 'EUR', amount: '1234567.89' },
        { currency: 'GBP', amount: '0.01' },
        { currency: 'USD', amount: '0.30' },
      ])
      const { items } = await j.lines({ id: entry.id })
      expect(items[0]).toMatchObject({
        currency: 'USD',
        currencyAmount: '0.10',
        debit: '150.03',
        fx: { rate: '1500.333333', source: 'cbn_official', date: DAY },
      })
      expect(items.at(-1)).toMatchObject({ currency: 'NGN', fx: null, currencyAmount: `-${total}` })
    }))

  it('keeps totals past numeric(14,2) exact to the kobo', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const a = await w.accountId('1240')
      const b = await w.accountId('3200')
      const big = '999999999999.99'
      const entry = await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        lines: [dr(a, big), dr(a, big), dr(a, '0.03'), cr(b, big), cr(b, big), cr(b, '0.03')],
      })
      const j = clientAs(tx, w.org.owner).client.accounting.journals
      expect((await j.get({ id: entry.id })).totals).toEqual({
        debits: '2000000000000.01',
        credits: '2000000000000.01',
      })
      expect((await j.list({ entityId: w.victoria.id })).items[0]).toMatchObject({
        totalNgn: '2000000000000.01',
        debit: { more: 0 },
      })
    }))
})

describe('entry with records gone or archived', TIMEOUT, () => {
  it('shows a sale and buyer a register Undo deleted as removed, keeping their ids', () =>
    withRollback(async (tx) => {
      const w = await viewsWorld(tx)
      const j = w.viewer(w.tunde.user)
      const opening = (await j.list({ entityId: w.victoria.id, q: 'JE-0001' })).items[0]
      const id = opening?.id ?? ''
      const before = (await j.lines({ id })).items.find((l) => l.sale)
      await raw(
        tx,
        sql`delete from subscriptions where organization_id = ${w.org.id} and id = ${before?.sale?.id}`,
        sql`delete from contacts where organization_id = ${w.org.id} and id = ${before?.contact?.id}`,
      )
      const after = (await j.lines({ id })).items.find((l) => l.sale)
      expect(after?.sale).toEqual({ id: before?.sale?.id, ref: null, buyer: null, removed: true })
      expect(after?.contact).toEqual({ id: before?.contact?.id, name: null })
      expect((await j.list({ entityId: w.victoria.id, q: 'SUB-0001' })).total).toBe(0)
      await expect(j.get({ id })).resolves.toMatchObject({ lineCount: 3 })
    }))

  it('keeps naming an archived project, buyer, bank account and ledger account', () =>
    withRollback(async (tx) => {
      const w = await viewsWorld(tx)
      const j = w.viewer(w.tunde.user)
      const opening = (await j.list({ entityId: w.victoria.id, q: 'JE-0001' })).items[0]
      const id = opening?.id ?? ''
      const before = await j.lines({ id })
      await raw(
        tx,
        sql`update projects set archived_at = now() where organization_id = ${w.org.id}`,
        sql`update contacts set archived_at = now() where organization_id = ${w.org.id}`,
        sql`update collection_accounts set archived_at = now(),
          archived_by_user_id = ${w.org.owner.id} where organization_id = ${w.org.id}`,
        sql`update ledger_accounts set archived_at = now(), archived_by_user_id = ${w.org.owner.id}
          where organization_id = ${w.org.id} and collection_account_id is not null`,
      )
      expect(await j.lines({ id })).toEqual(before)
    }))

  it('words a covered reversal whose receipt row is gone, without failing', () =>
    withRollback(async (tx) => {
      const w = await viewsWorld(tx)
      const j = w.viewer(w.tunde.user)
      const [covered] = (await j.list({ entityId: w.victoria.id })).items
      await raw(tx, sql`delete from receipts where id = ${w.covered.receiptId}`)
      await expect(j.get({ id: covered?.id ?? '' })).resolves.toMatchObject({
        source: { label: 'Record removed', target: null },
        covered: { label: 'receipt', openingEntry: { number: 'JE-0001' } },
      })
    }))
})

describe('posted together is claimed only when it is true', TIMEOUT, () => {
  const world = async (tx: DbOrTx) => {
    const w = await ledgerWorld(tx)
    const a = await w.accountId('1240')
    const b = await w.accountId('3200')
    const original = await writeEntry(tx, w.org, {
      entityId: w.victoria.id,
      sourceType: 'receipt',
      event: 'recorded',
      lines: [dr(a, '10.00'), cr(b, '10.00')],
    })
    const between = () =>
      writeEntry(tx, w.org, { entityId: w.victoria.id, lines: [dr(a, '1.00'), cr(b, '1.00')] })
    const reverse = () =>
      writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        sourceType: 'receipt',
        sourceId: original.sourceId,
        event: 'reversed',
        reverses: original.id,
        lines: [cr(a, '10.00'), dr(b, '10.00')],
      })
    const system = sql`update journal_entries set posted_by_user_id = null where id = ${original.id}`
    const j = clientAs(tx, w.org.owner).client.accounting.journals
    return { original, between, reverse, system, j }
  }
  const none = { postedWithReversal: null, postedEarlyFor: null }

  it('not when the reversal was posted at another moment', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const reversal = await w.reverse()
      await raw(
        tx,
        w.system,
        sql`update journal_entries set posted_at = posted_at + interval '1 second'
          where id = ${reversal.id}`,
      )
      expect(await w.j.get({ id: w.original.id })).toMatchObject(none)
      expect(await w.j.get({ id: reversal.id })).toMatchObject(none)
    }))

  it('not when another entry was numbered between the two', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await w.between()
      const reversal = await w.reverse()
      await raw(tx, w.system)
      expect(await w.j.get({ id: w.original.id })).toMatchObject(none)
      expect(await w.j.get({ id: reversal.id })).toMatchObject(none)
    }))

  it('not when a person posted the original', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const reversal = await w.reverse()
      expect(await w.j.get({ id: w.original.id })).toMatchObject(none)
      expect(await w.j.get({ id: reversal.id })).toMatchObject({
        ...none,
        reverses: { number: 'JE-0001' },
      })
    }))
})
