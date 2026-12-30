import { dueOn } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { WHT_TO_REMIT_CHECK } from '@/modules/ledger/close/checklist/wht'
import { withRollback } from '@/test/db'
import { createEntity } from '@/test/factories'
import { financeHome } from '../home.service'
import { financeOverview } from '../overview.service'
import { leftPeriods, openMonths } from './periods'
import {
  clearPayments,
  months,
  type Payment,
  randomHistory,
  startBooksLike,
  writeHistory,
} from './taxes.history.test-world'
import { type TaxesWorld, taxesWorld } from './taxes.test-world'

// The sums behind the WHT views against a per-payment anti-join, over seeded histories.
const T = { timeout: 120_000 }

async function companies(tx: DbOrTx, w: TaxesWorld) {
  const third = await createEntity(tx, w.org, { name: 'Lekki Heights Ltd' })
  return [
    { id: w.victoria.id, name: w.victoria.name },
    { id: w.parkview.id, name: w.parkview.name },
    { id: third.id, name: third.name },
  ]
}

type Left = { entity_id: string; month: string; who: string; left: string }

/**
 * The truth, payment by payment: WHT on lines of payments neither reversed nor covered by a live
 * remittance (one with no reversal row, decision 0086).
 */
async function antiJoin(tx: DbOrTx, org: string, before: string | null): Promise<Left[]> {
  const r = await tx.execute<Left>(sql`
    select p.entity_id, date_trunc('month', p.paid_on)::date::text as month,
      coalesce(w.authority_state, 'nrs') as who, sum(w.amount)::text as left
    from bill_payments p
    join bill_payment_wht w on w.organization_id = p.organization_id and w.payment_id = p.id
    where p.organization_id = ${org} and p.wht_amount > 0 and w.amount > 0
      and (${before}::date is null or p.paid_on < ${before}::date)
      and not exists (select 1 from bill_payment_reversals v where v.payment_id = p.id)
      and not exists (select 1 from wht_remittance_items i where i.payment_id = p.id
        and not exists (select 1 from wht_remittance_reversals x
          where x.remittance_id = i.remittance_id))
    group by 1, 2, 3`)
  return r.rows
}

const monthKeys = (rows: readonly { entity_id: string; month: string }[]) =>
  [...new Set(rows.map((r) => `${r.entity_id} ${r.month}`))].sort()

const asLines = (rows: readonly Left[]) =>
  rows.map((r) => `${r.entity_id} ${r.month} ${r.who} ${r.left}`).sort()

async function agrees(
  tx: DbOrTx,
  w: TaxesWorld,
  list: { id: string; name: string }[],
  before: string | null,
) {
  const truth = await antiJoin(tx, w.org.id, before)
  const open = await openMonths(tx, w.org.id, list, before)
  expect(monthKeys(open)).toEqual(monthKeys(truth))
  expect(open).toHaveLength(monthKeys(truth).length)
  expect(open.map((o) => o.month)).toEqual(
    [...open.map((o) => o.month)].sort((a, b) => b.localeCompare(a)),
  )
  const periods = await leftPeriods(tx, w.org.id, list, before, 1000)
  expect(asLines(periods.map((p) => ({ ...p, who: p.authority_state ?? 'nrs' }) as Left))).toEqual(
    asLines(truth),
  )
}

async function history(tx: DbOrTx, payments: (ids: string[]) => Payment[]) {
  const w = await taxesWorld(tx)
  const list = await companies(tx, w)
  await clearPayments(tx, w)
  await writeHistory(tx, w, payments(list.map((c) => c.id)))
  return { w, list }
}

describe('openMonths and leftPeriods against a per-payment anti-join', () => {
  it.each([1, 7, 42, 1999])(
    'agree over 30 months, three companies, gaps and reversals (seed %i)',
    (seed) =>
      withRollback(async (tx) => {
        const span = months('2024-07', 30)
        const { w, list } = await history(tx, (ids) =>
          ids.flatMap((id, i) => randomHistory(seed * 10 + i, id, span)),
        )
        for (const before of [null, '2026-12-01', '2025-06-01', '2024-07-01']) {
          await agrees(tx, w, list, before)
        }
      }),
    T.timeout,
  )

  it.each([2, 13, 77])(
    'agree with remittances reversed, remitted again or their payments reversed (seed %i)',
    (seed) =>
      withRollback(async (tx) => {
        const span = months('2025-01', 24)
        const { w, list } = await history(tx, (ids) =>
          ids.flatMap((id, i) =>
            randomHistory(seed * 10 + i, id, span, { remit: 0.8, reverseRemittance: 0.5 }),
          ),
        )
        const reversed = await tx.execute<{ n: number }>(sql`select count(*)::int as n
          from wht_remittance_reversals where organization_id = ${w.org.id}`)
        expect(reversed.rows[0]?.n).toBeGreaterThan(0)
        for (const before of [null, '2026-06-01', '2025-09-01']) {
          await agrees(tx, w, list, before)
        }
      }),
    T.timeout,
  )

  it(
    'agree when a reversed remittance leaves its month open, and when it is remitted again',
    T,
    () =>
      withRollback(async (tx) => {
        const { w, list } = await history(tx, ([a = '', b = '']) => [
          // a: December remitted, then reversed: December is open again, nothing else is.
          {
            entityId: a,
            paidOn: '2026-12-10',
            who: 'nrs',
            amount: '50.00',
            remittedOn: '2027-01-10',
            remittanceReversedOn: '2027-01-20',
          },
          {
            entityId: a,
            paidOn: '2026-11-10',
            who: 'nrs',
            amount: '9.00',
            remittedOn: '2026-12-01',
          },
          // b: remitted, reversed and remitted again, dated before the reversal: nothing left.
          {
            entityId: b,
            paidOn: '2026-10-10',
            who: 'Ogun',
            amount: '70.00',
            remittedOn: '2026-11-05',
            remittanceReversedOn: '2026-11-20',
            reRemittedOn: '2026-11-06',
          },
        ])
        await agrees(tx, w, list, null)
        expect(await openMonths(tx, w.org.id, list, null)).toEqual([
          { entity_id: list[0]?.id, month: '2026-12-01' },
        ])
      }),
  )

  it.each([5, 23])(
    'agree when nearly everything is remitted and little is scattered far back (seed %i)',
    (seed) =>
      withRollback(async (tx) => {
        const span = months('2023-01', 48)
        const { w, list } = await history(tx, (ids) =>
          ids.flatMap((id, i) => randomHistory(seed * 10 + i, id, span, { remit: 0.97 })),
        )
        await agrees(tx, w, list, null)
        await agrees(tx, w, list, '2025-01-01')
      }),
    T.timeout,
  )

  it('agree across 55 companies with different newest months', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const list = []
      for (let i = 0; i < 55; i++) {
        const c = await createEntity(tx, w.org, { name: `SPV ${String(i).padStart(2, '0')}` })
        list.push({ id: c.id, name: c.name })
      }
      await clearPayments(tx, w)
      const span = months('2025-01', 24)
      await writeHistory(
        tx,
        w,
        list.flatMap((c, i) => randomHistory(900 + i, c.id, span.slice(0, 1 + (i % 24)))),
      )
      await agrees(tx, w, list, null)
    }),
  )

  it('find WHT left in an old month only, beyond a long run of empty months', T, () =>
    withRollback(async (tx) => {
      const { w, list } = await history(tx, ([a = '', b = '', c = '']) => [
        { entityId: a, paidOn: '2024-01-31', who: 'Ogun', amount: '0.01' },
        { entityId: a, paidOn: '2026-12-20', who: 'nrs', amount: '5.00', remittedOn: '2027-01-05' },
        // b: everything recent is open, so its newest three months aren't a's.
        { entityId: b, paidOn: '2025-02-28', who: 'nrs', amount: '10.00' },
        { entityId: b, paidOn: '2025-04-30', who: 'nrs', amount: '11.00' },
        // c: only a remittance in an old month, nothing left.
        { entityId: c, paidOn: '2024-03-01', who: 'nrs', amount: '9.00', remittedOn: '2024-04-02' },
      ])
      await agrees(tx, w, list, null)
      expect(await openMonths(tx, w.org.id, list, null)).toEqual([
        { entity_id: list[1]?.id, month: '2025-04-01' },
        { entity_id: list[1]?.id, month: '2025-02-01' },
        { entity_id: list[0]?.id, month: '2024-01-01' },
      ])
    }),
  )

  it('find an old month when the recent months are remitted and empty months lie between', T, () =>
    withRollback(async (tx) => {
      const { w, list } = await history(tx, ([a = '']) => [
        { entityId: a, paidOn: '2025-01-15', who: 'nrs', amount: '100.00' },
        { entityId: a, paidOn: '2025-09-15', who: 'nrs', amount: '7.00' },
        {
          entityId: a,
          paidOn: '2025-09-15',
          who: 'Ogun',
          amount: '7.00',
          reversedOn: '2025-10-01',
        },
        { entityId: a, paidOn: '2026-11-15', who: 'nrs', amount: '3.00', remittedOn: '2026-12-01' },
        { entityId: a, paidOn: '2026-12-15', who: 'nrs', amount: '4.00' },
      ])
      await agrees(tx, w, list, null)
      expect((await openMonths(tx, w.org.id, list, null)).map((m) => m.month)).toEqual([
        '2026-12-01',
        '2025-09-01',
        '2025-01-01',
      ])
    }),
  )

  it('keep only the newest months per company at the cap', T, () =>
    withRollback(async (tx) => {
      const span = months('2025-01', 14)
      const { w, list } = await history(tx, ([a = '', b = '']) =>
        [a, b].flatMap((entityId) =>
          span.map((m) => ({ entityId, paidOn: `${m}-10`, who: 'nrs' as const, amount: '1.00' })),
        ),
      )
      const kept = await leftPeriods(tx, w.org.id, list, null, 12)
      for (const c of list.slice(0, 2)) {
        const mine = kept.filter((p) => p.entity_id === c.id).map((p) => p.month)
        expect(mine.sort()).toEqual(span.slice(2).map((m) => `${m}-01`))
      }
    }),
  )
})

describe('WHT ready to remit as at a day, against a per-payment anti-join', () => {
  const RULE_DAY = { nrs: 21, state: 30 }

  async function truthAsAt(tx: DbOrTx, org: string, entityId: string, t: string) {
    const r = await tx.execute<Left>(sql`
      select p.entity_id, date_trunc('month', p.paid_on)::date::text as month,
        coalesce(w.authority_state, 'nrs') as who, sum(w.amount)::text as left
      from bill_payments p
      join bill_payment_wht w on w.organization_id = p.organization_id and w.payment_id = p.id
      where p.organization_id = ${org} and p.entity_id = ${entityId} and w.amount > 0
        and p.wht_amount > 0
        and p.paid_on <= ${t}
        and not exists (select 1 from bill_payment_reversals v
          where v.payment_id = p.id and v.reversed_on <= ${t})
        and not exists (select 1 from wht_remittance_items i
          join wht_remittances r on r.id = i.remittance_id
          where i.payment_id = p.id and r.paid_on <= ${t}
            and not exists (select 1 from wht_remittance_reversals x
              where x.remittance_id = r.id and x.reversed_on <= ${t}))
      group by 1, 2, 3`)
    return r.rows
  }

  it.each([4, 19])(
    'counts and totals them with remittances reversed and remitted again (seed %i)',
    (seed) =>
      withRollback(async (tx) => {
        const { w, list } = await history(tx, ([a = '']) =>
          randomHistory(seed, a, months('2026-01', 12), { remit: 0.8, reverseRemittance: 0.6 }),
        )
        const entityId = list[0]?.id ?? ''
        for (const through of [
          '2026-03-31',
          '2026-06-30',
          '2026-09-30',
          '2026-12-31',
          '2027-02-28',
        ]) {
          const overdue = (await truthAsAt(tx, w.org.id, entityId, through)).filter(
            (p) => dueOn(p.month, p.who === 'nrs' ? RULE_DAY.nrs : RULE_DAY.state) <= through,
          )
          const out = await WHT_TO_REMIT_CHECK.run(tx, {
            organizationId: w.org.id,
            entityId,
            companyName: 'Victoria Gardens Dev. Ltd',
            span: { from: `${through.slice(0, 7)}-01`, through, label: through.slice(0, 7) },
            startOn: '2025-12-31',
            viewer: (await w.ctx()).member,
          })
          const total = overdue.reduce((s, p) => s + Math.round(Number(p.left) * 100), 0)
          expect([through, out.state, out.state === 'open' ? out.count : 0]).toEqual([
            through,
            overdue.length ? 'open' : 'done',
            overdue.length,
          ])
          if (overdue.length) expect(out.amount).toBe((total / 100).toFixed(2))
        }
      }),
    T.timeout,
  )

  it.each([3, 11])(
    'counts and totals the overdue periods at each month end (seed %i)',
    (seed) =>
      withRollback(async (tx) => {
        const { w, list } = await history(tx, ([a = '']) =>
          randomHistory(seed, a, months('2026-01', 12), { remit: 0.7 }),
        )
        const entityId = list[0]?.id ?? ''
        for (const through of ['2026-03-31', '2026-08-31', '2026-12-31', '2027-02-28']) {
          const overdue = (await truthAsAt(tx, w.org.id, entityId, through)).filter(
            (p) => dueOn(p.month, p.who === 'nrs' ? RULE_DAY.nrs : RULE_DAY.state) <= through,
          )
          const out = await WHT_TO_REMIT_CHECK.run(tx, {
            organizationId: w.org.id,
            entityId,
            companyName: 'Victoria Gardens Dev. Ltd',
            span: { from: `${through.slice(0, 7)}-01`, through, label: through.slice(0, 7) },
            startOn: '2025-12-31',
            viewer: (await w.ctx()).member,
          })
          const total = overdue.reduce((s, p) => s + Math.round(Number(p.left) * 100), 0)
          expect([through, out.state, out.state === 'open' ? out.count : 0]).toEqual([
            through,
            overdue.length ? 'open' : 'done',
            overdue.length,
          ])
          if (overdue.length) expect(out.amount).toBe((total / 100).toFixed(2))
        }
      }),
    T.timeout,
  )
})

describe('due days on the tile and Home', () => {
  it('turn overdue the day after the due day, and reach Home 7 days ahead, not 8', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const tile = async (day: string) => (await financeOverview(await w.ctx(), {}, day)).taxesDue
      const home = async (day: string) => (await financeHome(await w.ctx(), {}, day)).whtDue
      expect((await tile('2027-01-21'))?.next?.overdue).toBe(false)
      expect((await tile('2027-01-21'))?.overdueCount).toBe(0)
      expect((await tile('2027-01-22'))?.next?.overdue).toBe(true)
      expect(await home('2027-01-13')).toEqual([])
      expect(await home('2027-01-14')).toHaveLength(1)
      expect(await home('2027-01-21')).toMatchObject([{ dueWords: 'Due today', overdue: false }])
      expect(await home('2027-01-22')).toMatchObject([{ dueWords: '1 day overdue', overdue: true }])
    }),
  )

  it.each([
    ['2027-01', '2027-02-28', '2027-03-01'],
    ['2028-01', '2028-02-29', '2028-03-01'],
  ])('clamp a state’s 30th for %s to the end of February', (month, due, after) =>
    withRollback(async (tx) => {
      const { w } = await history(tx, ([a = '']) => [
        { entityId: a, paidOn: `${month}-31`, who: 'Ogun', amount: '40000.00' },
      ])
      const tile = async (day: string) => (await financeOverview(await w.ctx(), {}, day)).taxesDue
      expect((await tile(due))?.next).toMatchObject({ dueOn: due, overdue: false })
      expect((await tile(after))?.next).toMatchObject({ dueOn: due, overdue: true })
    }),
  )

  it('cap Home at five rows by due date and count the rest', T, () =>
    withRollback(async (tx) => {
      const { w } = await history(tx, ([a = '']) =>
        months('2026-01', 7).map((m) => ({
          entityId: a,
          paidOn: `${m}-10`,
          who: 'nrs' as const,
          amount: '1.00',
        })),
      )
      const out = await financeHome(await w.ctx(), {}, '2027-01-02')
      expect(out.whtDue?.map((r) => r.key.month)).toEqual(months('2026-01', 5))
      expect(out.whtDueMore).toBe(2)
    }),
  )

  it('leave out a company whose books have not started', T, () =>
    withRollback(async (tx) => {
      const { w, list } = await history(tx, ([a = '', b = '']) => [
        { entityId: a, paidOn: '2026-12-10', who: 'nrs', amount: '1.00' },
        { entityId: b, paidOn: '2026-12-10', who: 'nrs', amount: '500.00' },
      ])
      const day = '2027-02-01'
      const all = (await financeOverview(await w.ctx(), {}, day)).taxesDue
      expect(all).toMatchObject({ overdueNgn: '1.00', moreNgn: '0.00' })
      expect((await financeHome(await w.ctx(), {}, day)).whtDue).toHaveLength(1)
      await startBooksLike(tx, w, list[1]?.id ?? '')
      const both = (await financeOverview(await w.ctx(), {}, day)).taxesDue
      expect(both?.overdueNgn).toBe('501.00')
      expect(both?.perCompany.map((c) => c.leftNgn)).toEqual(['500.00', '1.00'])
    }),
  )
})
