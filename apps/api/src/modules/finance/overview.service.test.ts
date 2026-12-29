import {
  addDays,
  addMonthsKeepDay,
  Decimal,
  lagosMonthOf,
  lagosTodayIso,
  toMoneyString,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { reverseSmallReceipt } from '@/modules/payments/reminders/reminders.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { countingDb } from '@/test/counting-db'
import { withRollback } from '@/test/db'
import { createMember, createOrganization } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { financeOverview } from './overview.service'
import { owedScenario } from './owed.test-world'

// The Finance overview (Finance slice 1 §8): Collected counts receipts not reversed this Lagos month
// to today (openings and later-dated rows left out, held cash counted and said), last month whole,
// per currency NGN first, at each receipt's own rate; Owed to you is overdue + due this week over
// active sales; nothing outside the member's companies and projects or this organization counts;
// a tile whose source isn't available is absent and its query never runs.

/** Moves a receipt to another day (test-only: receipts are never re-dated). */
async function redate(tx: DbOrTx, receiptId: string, day: string): Promise<void> {
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx.execute(sql`update receipts set received_on = ${day}::date where id = ${receiptId}`)
  await tx.execute(sql`set local session_replication_role = origin`)
}

/** An independent count of receipts that count, received from `from` to `to`. */
async function countedIn(tx: DbOrTx, organizationId: string, from: string, to: string) {
  const { rows } = await tx.execute<{ ngn: string; n: number }>(sql`
    select coalesce(sum(amount_ngn), 0)::numeric(14, 2)::text as ngn, count(*)::int as n
    from receipts where organization_id = ${organizationId} and kind = 'receipt'
      and status <> 'reversed' and received_on between ${from}::date and ${to}::date`)
  return { amountNgn: rows[0]?.ngn ?? '0.00', count: rows[0]?.n ?? 0 }
}

describe('finance.overview: Collected', { timeout: 60_000 }, () => {
  it('counts receipts not reversed this month to today, held cash said, at each receipt’s rate', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const held = await w.record(w.tunde.user, w.sales.late, '6000000.00', {
        method: 'cash',
        email: false,
      })
      expect(held.held).toBe(true)
      await reverseSmallReceipt(w, w.sales.late, 'wrong_amount')
      const later = await w.record(w.tunde.user, w.sales.soon, '2000.00', { email: false })
      await redate(tx, later.receipt.id, addDays(TODAY, 1))
      const { collected } = await w.client(w.aisha.user).client.finance.overview({})
      const month = lagosMonthOf(TODAY, 0)
      expect(collected?.thisMonth).toMatchObject({
        ...(await countedIn(tx, w.org.id, month.from, TODAY)),
        heldNgn: '6000000.00',
      })
      const [ngn, gbp] = collected?.thisMonth.byCurrency ?? []
      expect(ngn?.currency).toBe('NGN')
      expect(gbp).toMatchObject({ currency: 'GBP', count: 1 })
      // The NGN total is each receipt's own naira: the GBP one at its recorded rate.
      expect(collected?.thisMonth.amountNgn).not.toBe(
        toMoneyString(new Decimal(ngn?.amount ?? 0).plus(gbp?.amount ?? 0)),
      )
      expect(collected?.thisMonth.byCurrency.map((c) => c.count)).toEqual([
        (collected?.thisMonth.count ?? 0) - 1,
        1,
      ])
    }))

  it('reads last month whole and moves receipts across the month’s end', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const a = await w.record(w.tunde.user, w.sales.soon, '1500.00', { email: false })
      const b = await w.record(w.tunde.user, w.sales.soon, '2500.00', { email: false })
      const monthEnd = lagosMonthOf(addMonthsKeepDay(TODAY, 1), -1).to
      const nextFirst = addDays(monthEnd, 1)
      await redate(tx, a.receipt.id, monthEnd)
      await redate(tx, b.receipt.id, nextFirst)
      const ctx = await w.ctxOf(w.aisha.user)
      const onTheFirst = await financeOverview(ctx, {}, nextFirst)
      expect(onTheFirst.collected?.thisMonth).toMatchObject({ amountNgn: '2500.00', count: 1 })
      const last = lagosMonthOf(nextFirst, -1)
      expect(onTheFirst.collected?.lastMonth).toMatchObject(
        await countedIn(tx, w.org.id, last.from, last.to),
      )
      const onTheLast = await financeOverview(ctx, {}, monthEnd)
      expect(onTheLast.collected?.thisMonth).toMatchObject(
        await countedIn(tx, w.org.id, lagosMonthOf(monthEnd, 0).from, monthEnd),
      )
    }))

  it('turns the month at Lagos midnight: 23:30 UTC on 31 December is 1 January', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      // Next new year, so no receipt of the world's own day falls on it.
      const year = Number(TODAY.slice(0, 4)) + 1
      const r = await w.record(w.tunde.user, w.sales.soon, '1500.00', { email: false })
      await redate(tx, r.receipt.id, `${year}-01-01`)
      const today = lagosTodayIso(new Date(`${year - 1}-12-31T23:30:00Z`))
      expect(today).toBe(`${year}-01-01`)
      const out = await financeOverview(await w.ctxOf(w.aisha.user), {}, today)
      expect(out.asOf).toBe(today)
      expect(out.collected?.thisMonth).toMatchObject({ amountNgn: '1500.00', count: 1 })
    }))

  it('leaves out opening positions', () =>
    withRollback(async (tx) => {
      const { importedWorld, AS_AT } = await import(
        '@/modules/payments/opening-positions.test-world'
      )
      const { importOpeningPositions } = await import('@/modules/payments/opening-positions')
      const w = await importedWorld(tx)
      const sale = await w.sale()
      await importOpeningPositions(
        tx,
        w.ctx,
        w.job.id,
        [
          {
            subscriptionId: sale.subscriptionId,
            amount: '30000000.00',
            currency: 'NGN',
            asAt: AS_AT,
          },
        ],
        { today: TODAY },
      )
      const out = await financeOverview(await w.ctxOf(w.org.owner), {}, TODAY)
      expect(out.collected?.thisMonth).toMatchObject({ amountNgn: '0.00', count: 0 })
      expect(out.collected?.lastMonth).toMatchObject({ amountNgn: '0.00', count: 0 })
    }))
})

describe('finance.overview: Owed to you', { timeout: 60_000 }, () => {
  it('is overdue plus due this week, buyers late, the oldest bucket, ≈ with a foreign sale', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const { client } = w.client(w.aisha.user)
      const { owed } = await client.finance.overview({})
      const list = await client.finance.owed.list({})
      expect(owed?.overdue).toEqual(list.totals.overdue)
      expect(owed?.dueSoon).toEqual(list.totals.dueSoon)
      expect(owed).toMatchObject({
        amountNgnApprox: toMoneyString(
          list.items.reduce((s, r) => s.plus(r.owedNgnApprox), new Decimal(0)),
        ),
        approximate: true,
        buyersLate: 2,
        oldestBucket: '61-90',
      })
      expect(owed?.byCurrency.map((c) => [c.currency, c.sales])).toEqual([
        ['NGN', 3],
        ['GBP', 1],
      ])
      const perCompany = (entityId: string) =>
        toMoneyString(
          list.items
            .filter((r) => r.entity.id === entityId)
            .reduce((s, r) => s.plus(r.owedNgnApprox), new Decimal(0)),
        )
      expect(owed?.byEntity.map((e) => [e.name, e.amountNgnApprox]).sort()).toEqual(
        [
          ['Parkview Residences SPV Ltd', perCompany(w.parkview.id)],
          ['Victoria Gardens Dev. Ltd', perCompany(w.victoria.id)],
        ].sort(),
      )
    }))
})

describe('finance.overview: scope', { timeout: 60_000 }, () => {
  it('counts only the member’s companies and projects, and never another organization', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const funmi = await w.client(w.funmi.user).client.finance.overview({})
      expect(funmi.owed).toMatchObject({ overdue: { sales: 1 }, dueSoon: { sales: 0 } })
      expect(funmi.collected?.byEntity.map((e) => e.name)).toEqual(['Parkview Residences SPV Ltd'])
      expect(funmi.collected?.thisMonth.byCurrency.map((c) => c.currency)).toEqual(['NGN'])
      const vgOnly = await createMember(tx, w.org, { role: 'finance', projectIds: [w.vg.id] })
      const limited = await w.client(vgOnly.user).client.finance.overview({})
      expect(limited.collected?.byEntity.map((e) => e.name)).toEqual(['Victoria Gardens Dev. Ltd'])
      expect(limited.owed?.byEntity.map((e) => e.name)).toEqual(['Victoria Gardens Dev. Ltd'])
      const narrowed = await w.client(w.aisha.user).client.finance.overview({
        entityId: w.parkview.id,
      })
      expect(narrowed.collected).toMatchObject({ byEntity: [] })
      expect(narrowed.collected?.thisMonth).toEqual(funmi.collected?.thisMonth)
      expect(narrowed.owed?.byEntity).toEqual([])
    }))

  it('gives zeros, never an error, for a company outside scope or another organization', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const zeros = {
        collected: {
          thisMonth: { amountNgn: '0.00', count: 0, heldNgn: '0.00', byCurrency: [] },
          lastMonth: { amountNgn: '0.00', count: 0, heldNgn: '0.00', byCurrency: [] },
          byEntity: [],
        },
        owed: { amountNgnApprox: '0.00', buyersLate: 0, oldestBucket: null, byEntity: [] },
      }
      const funmi = w.client(w.funmi.user).client
      expect(await funmi.finance.overview({ entityId: w.victoria.id })).toMatchObject(zeros)
      const other = await createOrganization(tx)
      const theirs = clientAs(tx, other.owner).client
      expect(await theirs.finance.overview({})).toMatchObject(zeros)
      expect(await theirs.finance.overview({ entityId: w.victoria.id })).toMatchObject(zeros)
    }))
})

describe('finance.overview: tiles left out', { timeout: 60_000 }, () => {
  it('has exactly Collected, Owed to you and You owe with finance and vendor bills on', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const out = await w.client(w.aisha.user).client.finance.overview({})
      // You owe arrives with vendor bills (Finance slice 8); Cash needs the ledger's books.
      expect(Object.keys(out).sort()).toEqual(['asOf', 'collected', 'owed', 'youOwe'])
    }))

  it('leaves out a tile whose source isn’t available and never runs its query', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const real = await w.ctxOf(w.aisha.user)
      const counting = countingDb(tx)
      const ctx: ServiceContext = {
        ...real,
        db: counting.db,
        features: { ...real.features, has: (key) => key !== 'finance' && real.features.has(key) },
      }
      expect(await financeOverview(ctx, {}, TODAY)).toEqual({ asOf: TODAY })
      expect(counting.calls).toEqual([])
    }))
})
