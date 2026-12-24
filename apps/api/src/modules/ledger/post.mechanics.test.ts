import { Decimal } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { entityRecordCounters, receipts } from '@/db/schema'
import { TODAY } from '@/modules/sales/sales.test-world'
import { countingDb } from '@/test/counting-db'
import { withRollback } from '@/test/db'
import { ledgerReady, startBooks } from '@/test/factories'
import {
  breakAccount,
  ledgerOf,
  ledgerRowCount,
  type PostingWorld,
  postingWorld,
  START,
} from './posting.test-world'
import { type LedgerKey, post } from './seam'

// The posting mechanics (Finance slice 2 plan §5 and §9): nothing before the books start,
// idempotency by key, per-company gapless numbering (also under concurrency), and every company
// balancing after a mixed run.

const RACES = { timeout: 120_000 }

const ctxOf = (w: Pick<PostingWorld, 'org' | 'tunde'>) => ({
  organizationId: w.org.id,
  userId: w.tunde.user.id,
  name: 'Tunde Ola',
})

const receiptKeys = async (tx: typeof db | PostingWorld['tx'], orgId: string) =>
  (
    await tx.select({ id: receipts.id }).from(receipts).where(eq(receipts.organizationId, orgId))
  ).map((r): LedgerKey => ({ source: 'receipt', id: r.id, event: 'recorded' }))

const counter = async (tx: PostingWorld['tx'], orgId: string, entityId: string) =>
  (
    await tx
      .select({ last: entityRecordCounters.lastValue })
      .from(entityRecordCounters)
      .where(
        and(
          eq(entityRecordCounters.organizationId, orgId),
          eq(entityRecordCounters.entityId, entityId),
        ),
      )
  )[0]?.last ?? 0

/** A deterministic shuffle (Fisher–Yates on a fixed LCG). */
function shuffled<T>(items: readonly T[], seed = 7): T[] {
  const out = [...items]
  let s = seed
  for (let i = out.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) % 2 ** 31
    const j = s % (i + 1)
    const a = out[i] as T
    out[i] = out[j] as T
    out[j] = a
  }
  return out
}

describe('before the books start', () => {
  it('posts nothing: a source call reads the company and the books row, and writes nothing', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      await ledgerReady(tx, w.org)
      const sub = await w.offer('A-02', w.adaeze.id)
      await w.record(w.tunde.user, sub, '1000000.00')
      expect(await ledgerRowCount(tx, w.org.id)).toBe(0)
      const [key] = await receiptKeys(tx, w.org.id)
      if (!key) throw new Error('no receipt')
      const counting = countingDb(tx)
      expect(await post(counting.db, ctxOf(w), key)).toEqual({ outcome: 'not_started' })
      // One read with the locks, one of books_settings FOR SHARE; no insert anywhere.
      expect(counting.calls).toEqual(['execute', 'execute'])
      expect(await ledgerRowCount(tx, w.org.id)).toBe(0)
    }))

  it('posts nothing in an organization that has never opened Accounting', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      await w.setTerms({ percent: '0.00', clause: null }, { percent: '0.00', clause: null })
      const sub = await w.paidSale('A-02')
      const { refundId } = await w.endWithRefund(sub, 'cancelled')
      await w.pay(w.tunde.user, refundId, '1000.00')
      expect(await ledgerRowCount(tx, w.org.id)).toBe(0)
      const books = await tx.execute(
        sql`select 1 from books_settings where organization_id = ${w.org.id}`,
      )
      expect(books.rows).toEqual([])
    }))
})

describe('idempotency', () => {
  it('a key posted twice is one entry and uses no second number', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      await w.record(w.tunde.user, sub, '1000000.00')
      const [key] = await receiptKeys(tx, w.org.id)
      if (!key) throw new Error('no receipt')
      expect(await post(tx, ctxOf(w), key)).toEqual({ outcome: 'already' })
      expect(await counter(tx, w.org.id, w.victoria.id)).toBe(1)
      expect(await ledgerOf(tx, w.org.id)).toHaveLength(1)
    }))

  it(
    'replaying every key of a 200-receipt world twice, shuffled, gives the same entries',
    RACES,
    () =>
      withRollback(async (tx) => {
        const w = await postingWorld(tx, { started: false })
        const sub = await w.offer('A-02', w.adaeze.id)
        const one = await w.record(w.tunde.user, sub, '1000.00', { email: false })
        // 199 more like it, copied behind the receipts' guards (test-only: the ledger reads rows).
        // Needs a superuser or GRANT SET ON PARAMETER session_replication_role (test DB only).
        await tx.execute(sql`set local session_replication_role = replica`)
        await tx.execute(sql`insert into receipts (organization_id, entity_id, subscription_id,
          contact_id, kind, number, received_on, amount, currency, amount_ngn, method,
          collection_account_id, bank_reference, status, recorded_by_user_id, snapshot)
        select organization_id, entity_id, subscription_id, contact_id, kind, number + g,
          received_on, amount, currency, amount_ngn, method, collection_account_id,
          'TRF-' || g, status, recorded_by_user_id, snapshot
        from receipts, generate_series(1, 199) g where id = ${one.receipt.id}`)
        await tx.execute(sql`set local session_replication_role = origin`)
        await startBooks(tx, w.org, w.victoria.id, { startOn: START })
        const keys = await receiptKeys(tx, w.org.id)
        const replay = async (seed: number) => {
          const out = []
          for (const k of shuffled(keys, seed)) out.push(await post(tx, ctxOf(w), k))
          return out
        }
        const first = await replay(7)
        const again = await replay(11)
        expect(first.filter((r) => r.outcome === 'posted')).toHaveLength(200)
        expect(again.every((r) => r.outcome === 'already')).toBe(true)
        const entries = await ledgerOf(tx, w.org.id)
        expect(entries.map((e) => e.number)).toEqual(Array.from({ length: 200 }, (_, i) => i + 1))
        expect(new Set(entries.map((e) => e.rows[0]?.source_id)).size).toBe(200)
      }),
  )
})

describe('numbering', () => {
  it('a rolled-back posting gives its number back', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      await breakAccount(w, '2200')
      await tx
        .transaction(() => w.record(w.tunde.user, sub, '1000.00', { reference: 'X' }))
        .catch(() => null)
      expect(await counter(tx, w.org.id, w.victoria.id)).toBe(0)
      // Needs a superuser or GRANT SET ON PARAMETER session_replication_role (test DB only).
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update ledger_account_companies
        set switched_off_at = null, switched_off_by_user_id = null
        where organization_id = ${w.org.id}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      await w.record(w.tunde.user, sub, '1000.00', { reference: 'Y' })
      expect((await ledgerOf(tx, w.org.id)).map((e) => e.number)).toEqual([1])
    }))
})

describe('posting under concurrent connections', RACES, () => {
  /** A committed world with `count` receipts recorded before the books, then the books started. */
  async function committed(count: number) {
    const w = await db.transaction(async (tx) => {
      const world = await postingWorld(tx, { started: false })
      const sub = await world.offer('A-02', world.adaeze.id)
      for (let i = 0; i < count; i++) {
        await world.record(world.tunde.user, sub, '1000.00', { reference: `R-${i}`, email: false })
      }
      return world
    })
    await db.transaction((tx) => startBooks(tx, w.org, w.victoria.id, { startOn: START }))
    return { w, keys: await receiptKeys(db, w.org.id) }
  }

  it('two connections posting one key: one entry, no error to either', async () => {
    const { w, keys } = await committed(1)
    const key = keys[0] as LedgerKey
    const results = await Promise.all(
      [0, 1].map(() => db.transaction((tx) => post(tx, ctxOf(w), key))),
    )
    expect(results.map((r) => r.outcome).sort()).toEqual(['already', 'posted'])
    expect(await ledgerOf(db, w.org.id)).toHaveLength(1)
  })

  it('20 postings at once in one company get 20 distinct consecutive numbers', async () => {
    const { w, keys } = await committed(20)
    await Promise.all(keys.map((k) => db.transaction((tx) => post(tx, ctxOf(w), k))))
    const numbers = (await ledgerOf(db, w.org.id)).map((e) => e.number).sort((a, b) => a - b)
    expect(numbers).toEqual(Array.from({ length: 20 }, (_, i) => i + 1))
  })
})

describe('a mixed run', () => {
  it('every entry and every company balances; each line sits in its entry’s company', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      await w.reverseRule()
      await w.setTerms({ percent: '10.00', clause: null }, { percent: '10.00', clause: null })
      const pv = await w.parkviewSaleWithFee()
      await w.record(w.tunde.user, pv, '29750000.00', { account: w.access })
      const naira = await w.paidSale('A-02')
      const pound = await w.paidSale('A-03', { fx: '1960.000000' })
      await w.record(w.tunde.user, pound, '3000.00', { ...w.gbp('1955.500000'), reference: 'G2' })
      const extra = await w.record(w.tunde.user, naira, '700000.00', { reference: 'N2' })
      const asked = await w.client(w.tunde.user).client.finance.receipts.reverse({
        id: extra.receipt.id,
        reason: 'wrong_subscription',
        note: 'Wrong buyer',
      })
      if (asked.status !== 'pending') throw new Error('expected pending')
      await w
        .client(w.aisha.user)
        .client.approvals.decide({ requestId: asked.requestId, decision: 'approve' })
      const { refundId } = await w.endWithRefund(pound, 'cancelled')
      const fx = { rate: '1971.250000', source: 'bank' as const, date: TODAY }
      await w.pay(w.tunde.user, refundId, '4000.00', { account: w.vgGbp, fx })
      const entries = await ledgerOf(tx, w.org.id)
      const keysIn = (entityId: string) =>
        entries.filter((e) => e.entityId === entityId).map((e) => e.key)
      expect(keysIn(w.parkview.id)).toEqual(['receipt:recorded'])
      expect(keysIn(w.victoria.id)).toEqual([
        'receipt:recorded',
        'receipt:recorded',
        'receipt:recorded',
        'receipt:recorded',
        'receipt:reversed',
        'refund:due',
        'refund_payment:paid',
      ])
      const byCompany = new Map<string, Decimal>()
      for (const e of entries) {
        const net = e.rows.reduce((t, r) => t.plus(r.debit).minus(r.credit), new Decimal(0))
        expect(net.toFixed(2)).toBe('0.00')
        byCompany.set(e.entityId, (byCompany.get(e.entityId) ?? new Decimal(0)).plus(net))
      }
      expect([...byCompany.values()].map((d) => d.toFixed(2))).toEqual(['0.00', '0.00'])
      const strays = await tx.execute<{
        n: number
      }>(sql`select count(*)::int as n from journal_lines l
        join journal_entries e on e.organization_id = l.organization_id and e.id = l.entry_id
        where l.organization_id = ${w.org.id} and l.entity_id <> e.entity_id`)
      expect(strays.rows[0]?.n).toBe(0)
    }))
})
