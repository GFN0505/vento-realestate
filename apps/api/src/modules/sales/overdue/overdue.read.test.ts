import { amountNgn, type OverdueRow } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { subscriptionMoney } from '@/modules/payments/seam'
import { withRollback } from '@/test/db'
import { createEntity, createOrganization, setOverride } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { TODAY } from '../sales.test-world'
import { GBP_RATE, type OverdueWorld, overdueWorld } from './overdue.test-world'

// Overdue buyers (Sales slice 7 plan §8): only active sales age; every figure is the money read's
// (decision 0042); the totals are the filtered set's, foreign sales at their own fixed rate; and
// the list, its totals and its count stay inside the member's companies and projects (the PR 1
// security review: the ageing helpers carry no scope of their own).

/** What the money read says each sale owes, as the list should show it. */
async function expected(w: OverdueWorld, id: string, currency: 'NGN' | 'GBP') {
  const o = (await subscriptionMoney(w.tx, w.org.id, [{ id, currency }], TODAY)).get(id)?.overdue
  if (!o) throw new Error('expected overdue')
  return {
    amount: o.amount,
    amountNgnApprox: currency === 'GBP' ? amountNgn(o.amount, GBP_RATE) : o.amount,
    oldestDueOn: o.oldestDueOn,
    days: o.days,
    bucket: o.bucket,
  }
}

const ids = (items: OverdueRow[]) => items.map((i) => i.subscriptionId)

// The world records receipts through the API: heavy under a full parallel run.
describe('sales.overdue.list', { timeout: 30_000 }, () => {
  it('lists active overdue sales only, oldest first, with the money read’s figures', () =>
    withRollback(async (tx) => {
      const w = await overdueWorld(tx)
      const { adaVg, chidiGbp, adaPv } = w.sales
      const list = await w.client(w.grace.user).client.sales.overdue.list({})
      // The offered sale is overdue on its deposit but never ages.
      expect(ids(list.items)).toEqual([adaPv, adaVg, chidiGbp])
      expect(list.total).toBe(3)
      for (const [id, currency] of [
        [adaPv, 'NGN'],
        [adaVg, 'NGN'],
        [chidiGbp, 'GBP'],
      ] as const) {
        expect(list.items.find((i) => i.subscriptionId === id)).toMatchObject(
          await expected(w, id, currency),
        )
      }
      const gbp = list.items.find((i) => i.subscriptionId === chidiGbp)
      expect(gbp).toMatchObject({
        currency: 'GBP',
        buyer: { name: 'Chidi Eze', segment: 'diaspora_uk', timeZone: 'Europe/London' },
        unit: { number: 'A-03' },
        project: { name: 'Victoria Gardens Phase 2' },
        hasEmail: true,
        promiseOn: null,
        lastContact: null,
      })
    }))

  it('totals the filtered set in naira at each sale’s own rate, per currency, buyers once', () =>
    withRollback(async (tx) => {
      const w = await overdueWorld(tx)
      const { adaVg, chidiGbp, adaPv } = w.sales
      const list = await w.client(w.grace.user).client.sales.overdue.list({ pageSize: 1 })
      const ngn = [await expected(w, adaVg, 'NGN'), await expected(w, adaPv, 'NGN')]
      const gbp = await expected(w, chidiGbp, 'GBP')
      const sum = (xs: string[]) => xs.reduce((s, x) => s + Math.round(Number(x) * 100), 0)
      expect(list.items).toHaveLength(1)
      expect(list.total).toBe(3)
      expect(list.totals).toEqual({
        amountNgnApprox: (
          sum([...ngn.map((n) => n.amountNgnApprox), gbp.amountNgnApprox]) / 100
        ).toFixed(2),
        approximate: true,
        // Adaeze has two overdue sales: one buyer.
        buyers: 2,
        sales: 3,
        byCurrency: [
          { currency: 'NGN', amount: (sum(ngn.map((n) => n.amount)) / 100).toFixed(2), sales: 2 },
          { currency: 'GBP', amount: gbp.amount, sales: 1 },
        ],
      })
    }))

  it('filters by bucket, segment, search, company and project, and sorts by amount', () =>
    withRollback(async (tx) => {
      const w = await overdueWorld(tx)
      const { adaVg, chidiGbp, adaPv } = w.sales
      const { client } = w.client(w.grace.user)
      const bucketOf = async (id: string) => (await expected(w, id, 'NGN')).bucket
      const list = (input: Parameters<typeof client.sales.overdue.list>[0]) =>
        client.sales.overdue.list(input).then((l) => ids(l.items))
      expect(await list({ bucket: await bucketOf(adaVg) })).toEqual([adaVg])
      expect(await list({ segment: 'diaspora_uk' })).toEqual([chidiGbp])
      expect(await list({ q: 'chidi' })).toEqual([chidiGbp])
      expect(await list({ q: 'B-01' })).toEqual([adaPv])
      expect(await list({ q: '0803 123 4567' })).toEqual([adaPv, adaVg])
      const vgDetail = await client.sales.subscriptions.get({ id: adaVg })
      expect(await list({ q: vgDetail.number })).toEqual([adaVg])
      expect(await list({ entityId: w.parkview.id })).toEqual([adaPv])
      expect(await list({ projectId: w.vg.id })).toEqual([adaVg, chidiGbp])
      // Amount in naira: the GBP sale (₦85m at ≈ its rate) is not the biggest by its own figure.
      const byAmount = await client.sales.overdue.list({ sort: 'amount' })
      const ngnOf = (i: OverdueRow) => Number(i.amountNgnApprox)
      expect(byAmount.items.map(ngnOf)).toEqual(
        [...byAmount.items.map(ngnOf)].sort((a, b) => b - a),
      )
      const filtered = await client.sales.overdue.list({ segment: 'diaspora_uk' })
      expect(filtered.totals).toMatchObject({ sales: 1, buyers: 1, approximate: true })
    }))

  it('keeps a member limited by company to its sales, list, count and totals alike', () =>
    withRollback(async (tx) => {
      const w = await overdueWorld(tx)
      const list = await w.client(w.funmi.user).client.sales.overdue.list({})
      expect(ids(list.items)).toEqual([w.sales.adaPv])
      const pv = await expected(w, w.sales.adaPv, 'NGN')
      expect(list.total).toBe(1)
      expect(list.totals).toEqual({
        amountNgnApprox: pv.amount,
        approximate: false,
        buyers: 1,
        sales: 1,
        byCurrency: [{ currency: 'NGN', amount: pv.amount, sales: 1 }],
      })
      // Asking for a company outside the limits gives nothing, never an error.
      const outside = await w.client(w.funmi.user).client.sales.overdue.list({
        entityId: w.victoria.id,
      })
      expect(outside).toMatchObject({ items: [], total: 0, totals: { sales: 0, buyers: 0 } })
    }))

  it('keeps a member limited by project to its sales, list, count and totals alike', () =>
    withRollback(async (tx) => {
      const w = await overdueWorld(tx)
      const list = await w.client(w.halima.user).client.sales.overdue.list({})
      expect(ids(list.items)).toEqual([w.sales.adaVg, w.sales.chidiGbp])
      expect(list.total).toBe(2)
      expect(list.totals).toMatchObject({ sales: 2, buyers: 2, approximate: true })
      expect(list.totals.byCurrency.map((c) => c.currency)).toEqual(['NGN', 'GBP'])
      const outside = await w.client(w.halima.user).client.sales.overdue.list({
        projectId: w.pv.id,
      })
      expect(outside).toMatchObject({ items: [], total: 0, totals: { sales: 0 } })
    }))

  it('shows the newest call as the last contact; any later call ends a promise', () =>
    withRollback(async (tx) => {
      const w = await overdueWorld(tx)
      const { client } = w.client(w.grace.user)
      const sub = w.sales.adaVg
      const row = async () => (await client.sales.overdue.list({ q: 'A-02' })).items[0]
      await client.sales.calls.log({ subscriptionId: sub, outcome: 'no_answer' })
      await client.sales.calls.log({
        subscriptionId: sub,
        outcome: 'promised_to_pay',
        promiseOn: TODAY,
      })
      expect(await row()).toMatchObject({
        promiseOn: TODAY,
        lastContact: { kind: 'call', outcome: 'promised_to_pay' },
      })
      // Disputes after the promise: the pause ends (a mistaken promise is corrected the same way).
      await client.sales.calls.log({ subscriptionId: sub, outcome: 'disputes' })
      expect(await row()).toMatchObject({
        promiseOn: null,
        lastContact: { kind: 'call', outcome: 'disputes' },
      })
    }))

  it('is empty, totals included, while finance isn’t available to the organization', () =>
    withRollback(async (tx) => {
      const w = await overdueWorld(tx)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance', enabled: false })
      const list = await w.client(w.grace.user).client.sales.overdue.list({})
      expect(list).toMatchObject({ items: [], total: 0, totals: { sales: 0, buyers: 0 } })
    }))

  it('pages through the set and lists nothing of another organization', () =>
    withRollback(async (tx) => {
      const w = await overdueWorld(tx)
      const second = await w
        .client(w.grace.user)
        .client.sales.overdue.list({ page: 2, pageSize: 2 })
      expect(ids(second.items)).toEqual([w.sales.chidiGbp])
      expect(second.total).toBe(3)
      const other = await createOrganization(tx)
      const theirs = await createEntity(tx, other, { name: 'Theirs Ltd' })
      const { client } = clientAs(tx, other.owner)
      expect(await client.sales.overdue.list({})).toMatchObject({ items: [], total: 0 })
      expect((await client.sales.overdue.list({ entityId: w.victoria.id })).total).toBe(0)
      expect((await client.sales.overdue.list({ entityId: theirs.id })).total).toBe(0)
    }))
})
