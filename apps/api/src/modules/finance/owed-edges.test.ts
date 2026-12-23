import { randomUUID } from 'node:crypto'
import { addDays, Decimal, overdueBucket, toMoneyString } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { scheduleOf, subscriptionMoney } from '@/modules/payments/money-read'
import { at, inLagosAt } from '@/modules/payments/reminders/reminders.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createMember } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { financeOverview } from './overview.service'
import { owedScenario } from './owed.test-world'
import { listOwed } from './owed-read'

// Edge cases for Buyers who owe and the overview (Finance slice 1 §8): who is left out (ended
// sales, paid rows), the day boundaries of "overdue" and "due this week" and the ageing buckets,
// foreign sales, scope that leaves nothing, paging edges and tie-breaks, and the shared
// reminder rules (once a day across pages, quiet hours, Viewer).

const ids = (items: readonly { subscriptionId: string }[]) => items.map((i) => i.subscriptionId)
const FIRST_PAGE = { page: 1, pageSize: 25, show: 'all', sort: 'oldest' } as const

/** Test-only: no flow here ends a sale at will (the status guard stays off for the update). */
async function setStatus(tx: DbOrTx, id: string, status: string): Promise<void> {
  await tx.execute(sql`set local session_replication_role = replica`)
  // The table's status/date check: lapsed was never active, completed has its date.
  const dates =
    status === 'lapsed'
      ? sql`, activated_at = null, lapsed_at = now()`
      : status === 'completed'
        ? sql`, completed_at = now()`
        : sql``
  await tx.execute(sql`update subscriptions set status = ${status}${dates} where id = ${id}`)
  await tx.execute(sql`set local session_replication_role = origin`)
}

describe('finance.owed.list: who is left out', { timeout: 60_000 }, () => {
  it('leaves out cancelled, lapsed, defaulted and completed sales, in the list and the tile', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const { late, both, soon, pvLate } = w.sales
      await setStatus(tx, late, 'cancelled')
      await setStatus(tx, both, 'lapsed')
      await setStatus(tx, soon, 'defaulted')
      const { client } = w.client(w.aisha.user)
      const list = await client.finance.owed.list({})
      expect(ids(list.items)).toEqual([pvLate])
      expect(list.counts).toEqual({ all: 1, overdue: 1, dueSoon: 0 })
      const { owed } = await client.finance.overview({})
      expect(owed).toMatchObject({ buyersLate: 1, approximate: false })
      expect(owed?.byCurrency.map((c) => c.currency)).toEqual(['NGN'])
      await setStatus(tx, pvLate, 'completed')
      expect((await client.finance.owed.list({})).total).toBe(0)
      expect((await client.finance.overview({})).owed).toMatchObject({
        amountNgnApprox: '0.00',
        buyersLate: 0,
        oldestBucket: null,
        byCurrency: [],
      })
    }))

  it('counts a part-paid overdue row by its remainder and drops the sale once it is paid', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const { client } = w.client(w.aisha.user)
      const first = (await scheduleOf(tx, w.org.id, w.sales.late, TODAY)).find(
        (l) => l.kind === 'instalment',
      )
      const amount = new Decimal(first?.amount ?? 0)
      await w.record(w.tunde.user, w.sales.late, '1000000.00', { email: false, reference: 'P-1' })
      const row = (await client.finance.owed.list({})).items.find(
        (r) => r.subscriptionId === w.sales.late,
      )
      const remainder = toMoneyString(amount.minus('1000000.00'))
      expect(row).toMatchObject({ owed: remainder, overdue: { amount: remainder, rows: 1 } })
      await w.record(w.tunde.user, w.sales.late, remainder, { email: false, reference: 'P-2' })
      const after = await client.finance.owed.list({})
      expect(ids(after.items)).not.toContain(w.sales.late)
      expect(after.counts.overdue).toBe(2)
    }))

  it('reads a sale’s overdue and due-this-week figures as the money read model does, held cash included', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const held = await w.record(w.tunde.user, w.sales.late, '6000000.00', {
        method: 'cash',
        email: false,
      })
      expect(held.held).toBe(true)
      const list = await w.client(w.aisha.user).client.finance.owed.list({})
      const row = list.items.find((r) => r.subscriptionId === w.sales.late)
      const money = await subscriptionMoney(
        tx,
        w.org.id,
        [{ id: w.sales.late, currency: 'NGN' }],
        TODAY,
      )
      expect(row?.overdue?.amount ?? '0.00').toBe(
        money.get(w.sales.late)?.overdue?.amount ?? '0.00',
      )
    }))
})

describe('finance.owed.list: day boundaries', { timeout: 60_000 }, () => {
  it('is due this week from today to 7 days on, overdue from the day after', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const ctx = await w.ctxOf(w.aisha.user)
      const due = w.day(-10) // the `late` sale's instalment 1
      const rowOn = async (today: string) =>
        (await listOwed(ctx, FIRST_PAGE, today)).items.find(
          (r) => r.subscriptionId === w.sales.late,
        )
      expect(await rowOn(addDays(due, -8))).toBeUndefined()
      expect(await rowOn(addDays(due, -7))).toMatchObject({
        overdue: null,
        dueSoon: { firstDueOn: due },
      })
      expect(await rowOn(due)).toMatchObject({ overdue: null, dueSoon: { firstDueOn: due } })
      expect(await rowOn(addDays(due, 1))).toMatchObject({
        dueSoon: null,
        overdue: { days: 1, bucket: '1-30', oldestDueOn: due },
      })
    }))

  it.each([
    [30, '1-30'],
    [31, '31-60'],
    [60, '31-60'],
    [61, '61-90'],
    [90, '61-90'],
    [91, '90+'],
  ] as const)('puts a sale %i days late in the %s bucket and the tile agrees', (days, bucket) =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const ctx = await w.ctxOf(w.aisha.user)
      const today = addDays(w.day(-10), days)
      const list = await listOwed(ctx, { ...FIRST_PAGE, q: 'A-02' }, today)
      expect(list.items.find((r) => r.subscriptionId === w.sales.late)?.overdue).toMatchObject({
        days,
        bucket,
      })
      // The tile's bucket is the oldest overdue date in scope (Victoria Gardens' `both` is older).
      const scope = { entityId: w.victoria.id }
      const oldest = (await listOwed(ctx, { ...FIRST_PAGE, ...scope }, today)).items
        .map((r) => r.overdue?.oldestDueOn ?? '9999-12-31')
        .sort()[0]
      const tile = (await financeOverview(ctx, scope, today)).owed
      expect(tile?.oldestBucket).toBe(overdueBucket(oldest ?? today, today).bucket)
    }),
  )

  it('turns overdue across a month end and a leap day', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const ctx = await w.ctxOf(w.aisha.user)
      const due = w.day(-10)
      for (const today of ['2027-12-31', '2028-02-28', '2028-02-29', '2028-03-01']) {
        const list = await listOwed(ctx, { ...FIRST_PAGE, q: 'A-02' }, today)
        const row = list.items.find((r) => r.subscriptionId === w.sales.late)
        expect({ today, days: row?.overdue?.days }).toEqual({
          today,
          days: Math.round((Date.parse(today) - Date.parse(due)) / 86_400_000),
        })
      }
    }))
})

describe('finance.owed.list: foreign sales', { timeout: 60_000 }, () => {
  it('shows a GBP sale in pounds with naira at its own rate, and the tile adds up to the rows', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const { client } = w.client(w.aisha.user)
      const list = await client.finance.owed.list({})
      const row = list.items.find((r) => r.subscriptionId === w.sales.both)
      const rate = new Decimal('1960')
      expect(row?.owedNgnApprox).toBe(
        toMoneyString(
          new Decimal(row?.overdue?.amount ?? 0)
            .times(rate)
            .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
            .plus(
              new Decimal(row?.dueSoon?.amount ?? 0)
                .times(rate)
                .toDecimalPlaces(2, Decimal.ROUND_HALF_UP),
            ),
        ),
      )
      const { owed } = await client.finance.overview({})
      expect(owed?.byCurrency.find((c) => c.currency === 'GBP')).toMatchObject({
        amount: row?.owed,
        sales: 1,
      })
      expect(owed?.amountNgnApprox).toBe(
        toMoneyString(list.items.reduce((s, r) => s.plus(r.owedNgnApprox), new Decimal(0))),
      )
      expect(list.totals.overdue.byCurrency.map((c) => c.currency)).toEqual(['NGN', 'GBP'])
    }))

  it('is not approximate when the member only reaches naira sales', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const { owed } = await w.client(w.funmi.user).client.finance.overview({})
      expect(owed).toMatchObject({ approximate: false })
      expect(owed?.byCurrency.map((c) => c.currency)).toEqual(['NGN'])
    }))

  it('adds each Collected receipt at its own recorded rate, GBP shown in pounds beside the naira', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const { collected } = await w.client(w.aisha.user).client.finance.overview({})
      const { rows } = await tx.execute<{ gbp: string; ngn: string; rate_ngn: string }>(sql`
        select sum(amount)::text as gbp, sum(amount_ngn)::text as ngn,
          sum(amount * 1960)::text as rate_ngn
        from receipts where organization_id = ${w.org.id} and currency = 'GBP'
          and status <> 'reversed'`)
      const gbp = collected?.thisMonth.byCurrency.find((c) => c.currency === 'GBP')
      expect(gbp?.amount).toBe(toMoneyString(rows[0]?.gbp ?? '0'))
      expect(rows[0]?.ngn).toBe(rows[0]?.rate_ngn)
      expect(collected?.thisMonth.byCurrency[0]?.currency).toBe('NGN')
    }))
})

describe('finance.owed.list: scope that leaves nothing', { timeout: 60_000 }, () => {
  it('shows nothing to a member whose companies and projects don’t overlap', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const nobody = await createMember(tx, w.org, {
        role: 'finance',
        entityIds: [w.parkview.id],
        projectIds: [w.vg.id],
      })
      const { client } = w.client(nobody.user)
      expect(await client.finance.owed.list({})).toMatchObject({
        items: [],
        total: 0,
        counts: { all: 0, overdue: 0, dueSoon: 0 },
      })
      expect(await client.finance.overview({})).toMatchObject({
        collected: { thisMonth: { amountNgn: '0.00', count: 0 }, byEntity: [] },
        owed: { amountNgnApprox: '0.00', buyersLate: 0, oldestBucket: null, byEntity: [] },
      })
    }))

  it('keeps a project-limited member to their projects’ receipts in Collected', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const pvOnly = await createMember(tx, w.org, { role: 'finance', projectIds: [w.pv.id] })
      const { client } = w.client(pvOnly.user)
      const { collected } = await client.finance.overview({})
      const all = (await w.client(w.aisha.user).client.finance.overview({})).collected
      expect(collected?.byEntity.map((e) => e.name)).toEqual(['Parkview Residences SPV Ltd'])
      expect(
        new Decimal(collected?.thisMonth.amountNgn ?? 0).lt(all?.thisMonth.amountNgn ?? 0),
      ).toBe(true)
      expect((await client.finance.owed.list({ projectId: w.vg.id })).total).toBe(0)
    }))
})

describe('finance.owed.list: paging', { timeout: 60_000 }, () => {
  it('answers an empty page beyond the last, keeping the total and the counts', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const { client } = w.client(w.aisha.user)
      const out = await client.finance.owed.list({ page: 9, pageSize: 3 })
      expect(out).toMatchObject({ items: [], page: 9, pageSize: 3, total: 4 })
      expect(out.counts.all).toBe(4)
      expect(out.totals.overdue.sales).toBe(3)
    }))

  it('walks one row at a time through every sale once, in both sorts', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const { client } = w.client(w.aisha.user)
      for (const sort of ['oldest', 'amount'] as const) {
        const whole = ids((await client.finance.owed.list({ sort })).items)
        const walked: string[] = []
        for (const page of [1, 2, 3, 4]) {
          walked.push(...ids((await client.finance.owed.list({ sort, page, pageSize: 1 })).items))
        }
        expect({ sort, walked }).toEqual({ sort, walked: whole })
        expect(new Set(walked).size).toBe(4)
      }
    }))

  it('rejects a page of 0, a page size of 0 or over 100', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const { client } = w.client(w.aisha.user)
      for (const input of [{ page: 0 }, { pageSize: 0 }, { pageSize: 101 }]) {
        await expect(client.finance.owed.list(input), JSON.stringify(input)).rejects.toMatchObject({
          code: 'BAD_REQUEST',
        })
      }
    }))

  it('orders ties by the sale number, whichever the sort', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      // Parkview's B-02 on the same price and due date as `pvLate` (B-01): a tie.
      const a = w.sales.pvLate
      const b = await w.parkviewSale('B-02', { dueOn: w.day(-70) })
      const { client } = w.client(w.aisha.user)
      for (const sort of ['oldest', 'amount'] as const) {
        const items = (await client.finance.owed.list({ sort })).items
        const pair = items.filter((r) => [a, b].includes(r.subscriptionId))
        expect(pair.map((r) => r.number)).toEqual([...pair.map((r) => r.number)].sort())
        expect(pair[0]?.owed).toBe(pair[1]?.owed)
        expect(ids(pair)).toEqual([a, b])
      }
    }))
})

describe('finance.reminders: shared rules', { timeout: 60_000 }, () => {
  inLagosAt()

  it('skips a buyer Sales already reminded today, and Sales then skips Finance’s', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const ids = [w.sales.late]
      const sales = w.client(w.grace.user)
      const sent = await sales.client.sales.reminders.send({
        subscriptionIds: ids,
        requestKey: randomUUID(),
      })
      expect(sent.sent).toBe(1)
      const finance = w.client(w.aisha.user)
      const again = await finance.client.finance.reminders.send({
        subscriptionIds: ids,
        requestKey: randomUUID(),
      })
      expect(again).toMatchObject({
        sent: 0,
        skipped: [{ subscriptionId: w.sales.late, reason: 'reminded_today' }],
      })
      expect(finance.mailer.to('adaeze.okonkwo@example.com')).toHaveLength(0)
      expect(await w.reminders(w.sales.late)).toHaveLength(1)
    }))

  it.each([
    ['07:59', 'refused'],
    ['08:00', 'sent'],
    ['19:59', 'sent'],
    ['20:00', 'refused'],
  ] as const)('at %s Lagos time a reminder is %s', (time, outcome) =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const { client, mailer } = clientAs(tx, w.aisha.user, {
        activeOrganizationId: w.org.id,
        now: at(TODAY, time),
      })
      const send = client.finance.reminders.send({
        subscriptionIds: [w.sales.late],
        requestKey: randomUUID(),
      })
      if (outcome === 'refused') {
        await expect(send).rejects.toMatchObject({
          code: 'CONFLICT',
          data: { reason: 'quiet_hours' },
        })
        expect(mailer.messages).toEqual([])
      } else {
        expect((await send).sent).toBe(1)
      }
    }),
  )

  it('lets a Viewer read both pages but refuses to preview or send a reminder', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const { client, mailer } = w.client(w.viewer.user)
      expect((await client.finance.overview({})).owed?.buyersLate).toBe(2)
      expect((await client.finance.owed.list({})).total).toBe(4)
      const subscriptionIds = [w.sales.late]
      await expect(client.finance.reminders.preview({ subscriptionIds })).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
      await expect(
        client.finance.reminders.send({ subscriptionIds, requestKey: randomUUID() }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
      expect(mailer.messages).toEqual([])
      expect(await w.reminders()).toEqual([])
    }))
})
