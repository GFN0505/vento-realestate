import { addDays, Decimal } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { scheduleRows, subscriptions } from '@/db/schema'
import { sweepSales } from '@/modules/sales/settle'
import { saleInput, subscribeWorld } from '@/modules/sales/subscriptions.test-world'
import { withRollback } from '@/test/db'
import { createOrganization } from '@/test/factories'
import { subscriptionMoney } from './money-read'

// The money read (decision 0042) before receipts: what is owed, the deposit, the next due date,
// the overdue bucket on its edges, a lapsed sale, several sales in one call, and isolation.

async function world(tx: DbOrTx) {
  const w = await subscribeWorld(tx)
  const grace = w.client(w.grace.user).client
  const offer = async (unit: string, contactId: string) => {
    const out = await grace.sales.subscriptions.create(
      saleInput({
        unitId: await w.unitId(unit),
        contactId,
        priceListId: w.list.id,
        listPrice: unit.startsWith('C') ? '98000000.00' : '85000000.00',
        plan: w.plan24,
        emailLetter: false,
      }),
    )
    if (out.status !== 'created') throw new Error('expected created')
    const [sub] = await tx
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.id, out.subscription.id))
    if (!sub) throw new Error('missing')
    return sub
  }
  return { ...w, offer }
}

describe('subscriptionMoney', () => {
  it('reads nothing for no ids, and an offer as owed in full with its deposit next', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      expect((await subscriptionMoney(tx, w.org.id, [], '2026-12-09')).size).toBe(0)
      const sub = await w.offer('A-02', w.adaeze.id)
      const m = (await subscriptionMoney(tx, w.org.id, [sub], sub.subscribedOn)).get(sub.id)
      const rows = await tx
        .select()
        .from(scheduleRows)
        .where(eq(scheduleRows.subscriptionId, sub.id))
      const total = rows.reduce((s, r) => s.plus(r.amount), new Decimal(0)).toFixed(2)
      expect(m).toMatchObject({
        currency: 'NGN',
        contractTotal: total,
        received: '0.00',
        balance: total,
        credit: '0.00',
        percentPaid: 0,
        depositAmount: '25500000.00',
        depositPaid: false,
        nextDue: { dueOn: sub.offerValidUntil, amount: '25500000.00' },
        overdue: null,
        fullyPaid: false,
        refund: null,
      })
    }))

  it('puts the oldest overdue row in its bucket on each edge', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      const at = async (days: number) =>
        (await subscriptionMoney(tx, w.org.id, [sub], addDays(sub.offerValidUntil, days))).get(
          sub.id,
        )?.overdue
      expect(await at(0)).toBeNull()
      expect(await at(1)).toMatchObject({ days: 1, bucket: '1-30', amount: '25500000.00' })
      expect(await at(30)).toMatchObject({ days: 30, bucket: '1-30' })
      expect(await at(31)).toMatchObject({ days: 31, bucket: '31-60' })
      expect(await at(61)).toMatchObject({ bucket: '61-90' })
      expect(await at(91)).toMatchObject({ bucket: '90+' })
    }))

  it('reads a lapsed sale as nothing owed, two sales in one call, and never another organization', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const a = await w.offer('A-02', w.adaeze.id)
      const b = await w.offer('C-01', w.chidi.id)
      // Chidi's offer runs three days longer, so only Adaeze's lapses.
      await w.client(w.grace.user).client.sales.subscriptions.extendOffer({
        id: b.id,
        expectedVersion: 1,
        until: addDays(b.offerValidUntil, 3),
        reason: 'Waiting on his transfer',
        emailLetter: false,
      })
      await sweepSales(tx, new Date(`${a.offerValidUntil}T23:30:00Z`))
      const other = await createOrganization(tx)
      const both = await subscriptionMoney(tx, w.org.id, [a, b], a.subscribedOn)
      expect([...both.keys()].sort()).toEqual([a.id, b.id].sort())
      expect(both.get(a.id)).toMatchObject({
        contractTotal: '0.00',
        balance: '0.00',
        nextDue: null,
      })
      expect(both.get(b.id)?.contractTotal).not.toBe('0.00')
      // Asked under another organization, these ids are simply absent.
      expect((await subscriptionMoney(tx, other.id, [a, b], a.subscribedOn)).size).toBe(0)
    }))
})
