import { addDays, amountNgn, Decimal, overdueBucket, toMoneyString } from '@vento/shared'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { scheduleRows, subscriptions } from '@/db/schema'
import { TODAY } from '@/modules/sales/sales.test-world'
import { sweepSales } from '@/modules/sales/settle'
import { withRollback } from '@/test/db'
import { createMember, createUnits } from '@/test/factories'
import {
  activeOverdueFactsSql,
  bucketSql,
  overdueDaysSql,
  overdueFactsSql,
  overdueTotals,
} from './ageing'
import { scheduleOf, subscriptionMoney } from './money-read'
import { importOpeningPositions } from './opening-positions'
import { AS_AT, TODAY as IMPORT_TODAY, importedWorld } from './opening-positions.test-world'
import { DEPOSIT, receiptsWorld } from './receipts.test-world'

// Ageing in SQL is the twin of the TS money read (Sales slice 7 plan §8): `overdueFactsSql` and
// `bucketSql` give what `subscriptionMoney(...).overdue` gives, over a grid of sales (nothing
// paid, part paid, a reversed receipt, held cash, a lapsed sale's void rows, a second schedule
// version, opening positions, a GBP sale) and of days around every bucket edge. The totals'
// naira figure is each sale at its own fixed rate, rounded once.

type Sale = { id: string; currency: string; fxRate: string | null }
type Facts = {
  amount: string
  oldestDueOn: string
  rows: number
  days: number
  bucket: string
  amountNgnApprox: string
}

async function salesOf(tx: DbOrTx, organizationId: string, ids: readonly string[]) {
  return tx
    .select({
      id: subscriptions.id,
      currency: subscriptions.currency,
      fxRate: subscriptions.fxRate,
    })
    .from(subscriptions)
    .where(
      and(eq(subscriptions.organizationId, organizationId), inArray(subscriptions.id, [...ids])),
    )
}

async function sqlFacts(
  tx: DbOrTx,
  organizationId: string,
  ids: readonly string[],
  today: string,
  activeOnly = false,
) {
  const facts = activeOnly ? activeOverdueFactsSql : overdueFactsSql
  const { rows } = await tx.execute<{
    id: string
    amount: string
    oldest_due_on: string
    rows: number
    days: number
    bucket: string
    amount_ngn_approx: string
  }>(sql`
    select s.id, f.amount::text as amount, f.oldest_due_on::text as oldest_due_on, f.rows,
      ${overdueDaysSql(sql`f.oldest_due_on`, today)} as days,
      ${bucketSql(sql`f.oldest_due_on`, today)} as bucket,
      f.amount_ngn_approx::text as amount_ngn_approx
    from subscriptions s cross join lateral ${facts(sql`s`, today)} as f
    where s.organization_id = ${organizationId}
      and s.id in (${sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`)
  return new Map<string, Facts>(
    rows.map((r) => [
      r.id,
      {
        amount: r.amount,
        oldestDueOn: r.oldest_due_on,
        rows: r.rows,
        days: r.days,
        bucket: r.bucket,
        amountNgnApprox: r.amount_ngn_approx,
      },
    ]),
  )
}

async function tsFacts(tx: DbOrTx, organizationId: string, sales: readonly Sale[], today: string) {
  const money = await subscriptionMoney(tx, organizationId, sales, today)
  const out = new Map<string, Facts>()
  for (const s of sales) {
    const overdue = money.get(s.id)?.overdue
    if (!overdue) continue
    const lines = await scheduleOf(tx, organizationId, s.id, today)
    out.set(s.id, {
      amount: overdue.amount,
      oldestDueOn: overdue.oldestDueOn,
      rows: lines.filter((l) => l.status === 'overdue').length,
      days: overdue.days,
      bucket: overdue.bucket,
      amountNgnApprox: s.fxRate ? amountNgn(overdue.amount, s.fxRate) : overdue.amount,
    })
  }
  return out
}

/** The totals the TS read model gives for these active sales: exact sums, the naira rounded once. */
async function tsTotals(tx: DbOrTx, organizationId: string, sales: readonly Sale[], today: string) {
  const money = await subscriptionMoney(tx, organizationId, sales, today)
  const byCurrency = new Map<string, { amount: Decimal; sales: number }>()
  let ngn = new Decimal(0)
  for (const s of sales) {
    const o = money.get(s.id)?.overdue
    if (!o) continue
    const c = byCurrency.get(s.currency) ?? { amount: new Decimal(0), sales: 0 }
    byCurrency.set(s.currency, { amount: c.amount.plus(o.amount), sales: c.sales + 1 })
    // Each sale rounded to the kobo, then summed (owner, 15 Dec 2026).
    ngn = ngn.plus(s.fxRate ? amountNgn(o.amount, s.fxRate) : o.amount)
  }
  return {
    amountNgnApprox: toMoneyString(ngn),
    byCurrency: [...byCurrency].map(([currency, c]) => ({
      currency,
      amount: toMoneyString(c.amount),
      sales: c.sales,
    })),
  }
}

async function expectParity(tx: DbOrTx, organizationId: string, ids: string[], days: string[]) {
  const sales = await salesOf(tx, organizationId, ids)
  for (const today of days) {
    expect({ today, facts: await sqlFacts(tx, organizationId, ids, today) }).toEqual({
      today,
      facts: await tsFacts(tx, organizationId, sales, today),
    })
  }
}

/** The receipts world with five more 3-bed terraces on the list (A-05 to A-09). */
async function gridWorld(tx: DbOrTx) {
  const w = await receiptsWorld(tx)
  await createUnits(tx, w.org, w.vg, {
    type: w.t3,
    numbers: ['A-05', 'A-06', 'A-07', 'A-08', 'A-09'],
    areaId: w.blocks.a.id,
  })
  return w
}

/**
 * Moves a sale's version-1 deposit to 20 days after its first instalment (test-only: no service
 * reorders rows), so position order and due-date order differ. Returns the first instalment's day.
 */
async function swapDeposit(tx: DbOrTx, subscriptionId: string): Promise<string> {
  const rows = await tx
    .select()
    .from(scheduleRows)
    .where(eq(scheduleRows.subscriptionId, subscriptionId))
    .orderBy(scheduleRows.position)
  const deposit = rows.find((r) => r.kind === 'deposit')
  const first = rows.find((r) => r.kind === 'instalment')
  if (!deposit || !first) throw new Error('expected a deposit and an instalment')
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx
    .update(scheduleRows)
    .set({ dueOn: addDays(first.dueOn, 20) })
    .where(eq(scheduleRows.id, deposit.id))
  await tx.execute(sql`set local session_replication_role = origin`)
  return first.dueOn
}

/** Copies a sale's version-1 rows as version 2, `shift` days later (no reschedule service yet). */
async function addVersion(tx: DbOrTx, subscriptionId: string, shift: number) {
  const rows = await tx
    .select()
    .from(scheduleRows)
    .where(eq(scheduleRows.subscriptionId, subscriptionId))
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx.insert(scheduleRows).values(
    rows.map(({ id: _id, createdAt: _c, updatedAt: _u, ...r }) => ({
      ...r,
      version: 2,
      dueOn: addDays(r.dueOn, shift),
    })),
  )
  await tx.execute(sql`set local session_replication_role = origin`)
}

describe('ageing parity: overdueFactsSql and bucketSql against subscriptionMoney', () => {
  it('agrees on every sale of the grid, on every bucket edge', { timeout: 60_000 }, () =>
    withRollback(async (tx) => {
      const w = await gridWorld(tx)
      await w.reverseRule()
      // Active, deposit paid: its instalments fall overdue one by one.
      const paid = await w.offer('A-02', w.adaeze.id)
      await w.record(w.tunde.user, paid, DEPOSIT)
      // Offered, deposit part paid, and a receipt reversed (it no longer counts).
      const part = await w.offer('A-03', w.adaeze.id)
      await w.record(w.tunde.user, part, '10000000.00')
      const wrong = await w.record(w.tunde.user, part, '1000000.00', { reference: 'WRONG-1' })
      const asked = await w.client(w.tunde.user).client.finance.receipts.reverse({
        id: wrong.receipt.id,
        reason: 'wrong_amount',
        note: 'Counted twice',
      })
      if (asked.status !== 'pending') throw new Error('expected pending')
      await w.client(w.aisha.user).client.approvals.decide({
        requestId: asked.requestId,
        decision: 'approve',
      })
      // Active with cash held for AML review on top (it counts and is allocated like any receipt).
      const held = await w.offer('A-05', w.adaeze.id)
      await w.record(w.tunde.user, held, DEPOSIT)
      expect((await w.record(w.tunde.user, held, '6000000.00', { method: 'cash' })).held).toBe(true)
      // A GBP sale at its own fixed rate, deposit paid in GBP.
      const gbp = await w.offer('A-06', w.chidi.id, { fx: { rate: '1960' } })
      const gbpMoney = (
        await subscriptionMoney(tx, w.org.id, [{ id: gbp, currency: 'GBP' }], TODAY)
      ).get(gbp)
      await w.record(w.tunde.user, gbp, gbpMoney?.depositAmount ?? '0.00', {
        currency: 'GBP',
        fx: { rate: '1960', source: 'cbn_official', date: TODAY },
        method: 'foreign_transfer',
        account: w.vgGbp,
      })
      // Two schedule versions: only the newest is read.
      const versioned = await w.offer('A-07', w.chidi.id)
      await w.record(w.tunde.user, versioned, DEPOSIT)
      await addVersion(tx, versioned, 10)
      // Lapsed with nothing paid: every row void, nothing overdue.
      const lapsed = await w.offer('A-08', w.chidi.id)
      const [offer] = await tx.select().from(subscriptions).where(eq(subscriptions.id, part))
      if (!offer) throw new Error('missing')
      await sweepSales(tx, new Date(`${offer.offerValidUntil}T23:30:00Z`))
      expect(await w.status(lapsed)).toBe('lapsed')
      // Offered and part paid, its rows' due dates out of position order: instalment 1 is due first.
      const swapped = await w.offer('A-09', w.adaeze.id)
      await w.record(w.tunde.user, swapped, '1000000.00')
      const firstDue = await swapDeposit(tx, swapped)

      const ids = [paid, part, held, gbp, versioned, lapsed, swapped]
      const due = offer.offerValidUntil
      const days = [TODAY, ...[0, 1, 30, 31, 60, 61, 90, 91, 200, 800].map((d) => addDays(due, d))]
      await expectParity(tx, w.org.id, ids, days)
      // Not a vacuous match: late on, every sale but the lapsed one is overdue.
      const lateDay = addDays(due, 800)
      const late = await sqlFacts(tx, w.org.id, ids, lateDay)
      expect([...late.keys()].sort()).toEqual(ids.filter((id) => id !== lapsed).sort())
      expect(late.get(gbp)?.amountNgnApprox).not.toBe(late.get(gbp)?.amount)
      // Oldest is the earliest due date, not the first row by position, in SQL and in TS.
      expect(late.get(swapped)?.oldestDueOn).toBe(firstDue)
      const tsSwapped = await subscriptionMoney(
        tx,
        w.org.id,
        [{ id: swapped, currency: 'NGN' }],
        lateDay,
      )
      expect(tsSwapped.get(swapped)?.overdue?.oldestDueOn).toBe(firstDue)
      // The active variant: the same facts for active sales, none for offered or lapsed ones.
      const active = await sqlFacts(tx, w.org.id, ids, lateDay, true)
      const activeIds = [paid, held, gbp, versioned]
      expect([...active.keys()].sort()).toEqual(activeIds.sort())
      for (const id of activeIds) expect(active.get(id)).toEqual(late.get(id))

      // The offered sale's deposit is its oldest row: each bucket edge lands where the spec says.
      const edge = async (d: number) =>
        (await sqlFacts(tx, w.org.id, [part], addDays(due, d))).get(part)
      expect(await edge(0)).toBeUndefined()
      expect(await edge(1)).toMatchObject({
        days: 1,
        bucket: '1-30',
        amount: '15500000.00',
        rows: 1,
      })
      for (const [d, bucket] of [
        [30, '1-30'],
        [31, '31-60'],
        [60, '31-60'],
        [61, '61-90'],
        [90, '61-90'],
        [91, '90+'],
      ] as const) {
        expect(await edge(d)).toMatchObject({ days: d, bucket })
        expect(overdueBucket(due, addDays(due, d)).bucket).toBe(bucket)
      }
    }),
  )

  it(
    'totals active sales only, each at its own rate, within the member’s companies',
    { timeout: 60_000 },
    () =>
      withRollback(async (tx) => {
        const w = await gridWorld(tx)
        const ngn = await w.offer('A-02', w.adaeze.id)
        await w.record(w.tunde.user, ngn, DEPOSIT)
        const gbp = await w.offer('A-06', w.chidi.id, { fx: { rate: '1960.125' } })
        const deposit = (
          await subscriptionMoney(tx, w.org.id, [{ id: gbp, currency: 'GBP' }], TODAY)
        ).get(gbp)
        await w.record(w.tunde.user, gbp, deposit?.depositAmount ?? '0.00', {
          currency: 'GBP',
          fx: { rate: '1960.125', source: 'cbn_official', date: TODAY },
          method: 'foreign_transfer',
          account: w.vgGbp,
        })
        // Offered: overdue on its deposit, but never in the totals.
        await w.offer('A-03', w.adaeze.id)
        const later = addDays(TODAY, 200)
        const ctx = { organizationId: w.org.id, member: (await w.ctxOf(w.org.owner)).member }
        const totals = await overdueTotals(tx, ctx, later)
        const expected = await tsTotals(
          tx,
          w.org.id,
          await salesOf(tx, w.org.id, [ngn, gbp]),
          later,
        )
        expect(totals).toEqual({
          amountNgnApprox: expected.amountNgnApprox,
          approximate: true,
          sales: 2,
          buyers: 2,
          byCurrency: expected.byCurrency,
        })
        expect(totals.byCurrency.map((c) => c.currency)).toEqual(['NGN', 'GBP'])
        // Parkview only: none of Victoria Gardens' sales.
        const parkview = await createMember(tx, w.org, {
          role: 'admin',
          entityIds: [w.parkview.id],
        })
        const limited = { organizationId: w.org.id, member: (await w.ctxOf(parkview.user)).member }
        expect(await overdueTotals(tx, limited, later)).toEqual({
          amountNgnApprox: '0.00',
          approximate: false,
          sales: 0,
          buyers: 0,
          byCurrency: [],
        })
      }),
  )

  it('agrees on imported sales with opening positions, NGN and GBP', { timeout: 60_000 }, () =>
    withRollback(async (tx) => {
      const w = await importedWorld(tx)
      const a = await w.sale()
      const b = await w.sale({ currency: 'GBP', contractPrice: '43000.00', fxRate: '1975.500000' })
      const c = await w.sale()
      await importOpeningPositions(
        tx,
        w.ctx,
        w.job.id,
        [
          { subscriptionId: a.subscriptionId, amount: '30000000.00', currency: 'NGN', asAt: AS_AT },
          { subscriptionId: b.subscriptionId, amount: '15000.00', currency: 'GBP', asAt: AS_AT },
        ],
        { today: IMPORT_TODAY },
      )
      const ids = [a.subscriptionId, b.subscriptionId, c.subscriptionId]
      const days = [0, 1, 29, 30, 31, 45, 61, 91, 400].map((d) => addDays(IMPORT_TODAY, d))
      await expectParity(tx, w.org.id, ids, days)
      expect((await sqlFacts(tx, w.org.id, ids, IMPORT_TODAY)).size).toBe(3)
      const ctx = { organizationId: w.org.id, member: (await w.ctxOf(w.org.owner)).member }
      const totals = await overdueTotals(tx, ctx, IMPORT_TODAY)
      const expected = await tsTotals(tx, w.org.id, await salesOf(tx, w.org.id, ids), IMPORT_TODAY)
      expect(totals).toMatchObject({ ...expected, approximate: true })
    }),
  )
})
