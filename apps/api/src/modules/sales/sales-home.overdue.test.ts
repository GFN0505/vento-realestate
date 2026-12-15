import { addDays } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { setOverride } from '@/test/factories'
import { overdueWorld } from './overdue/overdue.test-world'
import { TODAY } from './sales.test-world'

// Sales Home, slice 7 (plan §5): the *Overdue* tile reads what the Overdue buyers header reads over
// the same filters; the panel lists the oldest five; "promised to pay today" is for whoever logs
// calls. All three stay inside the member's companies and projects (PR 1 security review).

describe('sales.home: overdue', { timeout: 30_000 }, () => {
  it('shows the Overdue buyers header’s figures, the oldest first, and today’s promises', () =>
    withRollback(async (tx) => {
      const w = await overdueWorld(tx)
      const { client } = w.client(w.grace.user)
      await client.sales.calls.log({
        subscriptionId: w.sales.adaVg,
        outcome: 'promised_to_pay',
        promiseOn: TODAY,
      })
      const home = await client.sales.home({})
      const list = await client.sales.overdue.list({})
      expect(home.overdue).toEqual(list.totals)
      expect(home.overduePanel.map((p) => p.subscriptionId)).toEqual(
        list.items.map((i) => i.subscriptionId),
      )
      expect(home.overduePanel[0]).toMatchObject({
        buyerName: 'Adaeze Okonkwo',
        unitNumber: 'B-01',
        projectName: 'Parkview Residences',
        amount: list.items[0]?.amount,
        bucket: list.items[0]?.bucket,
      })
      const vg = list.items.find((i) => i.subscriptionId === w.sales.adaVg)
      expect(home.queue.promises).toEqual([
        {
          subscriptionId: w.sales.adaVg,
          number: vg?.number,
          buyerName: 'Adaeze Okonkwo',
          unitNumber: 'A-02',
          amount: vg?.amount,
          currency: 'NGN',
        },
      ])
      expect(home.queue.promisesMore).toBe(0)
    }))

  it('follows the company filter, and a later promise is not today’s', () =>
    withRollback(async (tx) => {
      const w = await overdueWorld(tx)
      const { client } = w.client(w.grace.user)
      await client.sales.calls.log({
        subscriptionId: w.sales.adaPv,
        outcome: 'promised_to_pay',
        promiseOn: TODAY,
      })
      await client.sales.calls.log({
        subscriptionId: w.sales.adaVg,
        outcome: 'promised_to_pay',
        promiseOn: TODAY,
      })
      // A promise for a later day is not today's.
      await client.sales.calls.log({
        subscriptionId: w.sales.chidiGbp,
        outcome: 'promised_to_pay',
        promiseOn: addDays(TODAY, 3),
      })
      const all = await client.sales.home({})
      expect(all.queue.promises.map((p) => p.subscriptionId).sort()).toEqual(
        [w.sales.adaPv, w.sales.adaVg].sort(),
      )
      const pv = await client.sales.home({ entityId: w.parkview.id })
      expect(pv.overdue).toEqual(
        (await client.sales.overdue.list({ entityId: w.parkview.id })).totals,
      )
      expect(pv.overduePanel.map((p) => p.subscriptionId)).toEqual([w.sales.adaPv])
      expect(pv.queue.promises.map((p) => p.subscriptionId)).toEqual([w.sales.adaPv])
    }))

  it('keeps a member limited by company to its sales: tile, panel and promises', () =>
    withRollback(async (tx) => {
      const w = await overdueWorld(tx)
      await w.client(w.grace.user).client.sales.calls.log({
        subscriptionId: w.sales.adaVg,
        outcome: 'promised_to_pay',
        promiseOn: TODAY,
      })
      const { client } = w.client(w.funmi.user)
      const home = await client.sales.home({})
      expect(home.overdue).toEqual((await client.sales.overdue.list({})).totals)
      expect(home.overdue).toMatchObject({ sales: 1, buyers: 1, approximate: false })
      expect(home.overduePanel.map((p) => p.subscriptionId)).toEqual([w.sales.adaPv])
      expect(home.queue.promises).toEqual([])
      // A company outside the limits: nothing, never an error.
      const outside = await client.sales.home({ entityId: w.victoria.id })
      expect(outside.overdue).toMatchObject({ sales: 0, buyers: 0, amountNgnApprox: '0.00' })
      expect(outside.overduePanel).toEqual([])
    }))

  it('keeps a member limited by project to its sales: tile, panel and promises', () =>
    withRollback(async (tx) => {
      const w = await overdueWorld(tx)
      await w.client(w.grace.user).client.sales.calls.log({
        subscriptionId: w.sales.adaPv,
        outcome: 'promised_to_pay',
        promiseOn: TODAY,
      })
      const { client } = w.client(w.halima.user)
      const home = await client.sales.home({})
      expect(home.overdue).toEqual((await client.sales.overdue.list({})).totals)
      expect(home.overdue).toMatchObject({ sales: 2, buyers: 2, approximate: true })
      expect(home.overduePanel.map((p) => p.subscriptionId)).toEqual([
        w.sales.adaVg,
        w.sales.chidiGbp,
      ])
      expect(home.queue.promises).toEqual([])
      const outside = await client.sales.home({ projectId: w.pv.id })
      expect(outside.overdue.sales).toBe(0)
    }))

  it('hides the tile, panel and promises while finance isn’t available', () =>
    withRollback(async (tx) => {
      const w = await overdueWorld(tx)
      await w.client(w.grace.user).client.sales.calls.log({
        subscriptionId: w.sales.adaVg,
        outcome: 'promised_to_pay',
        promiseOn: TODAY,
      })
      await setOverride(tx, w.org, { kind: 'release', key: 'finance', enabled: false })
      const home = await w.client(w.grace.user).client.sales.home({})
      expect(home.overdue).toMatchObject({ sales: 0, buyers: 0, amountNgnApprox: '0.00' })
      expect(home.overduePanel).toEqual([])
      expect(home.queue.promises).toEqual([])
    }))

  it('shows the tile to a viewer but not the promises, which are for whoever logs calls', () =>
    withRollback(async (tx) => {
      const w = await overdueWorld(tx)
      await w.client(w.grace.user).client.sales.calls.log({
        subscriptionId: w.sales.adaVg,
        outcome: 'promised_to_pay',
        promiseOn: TODAY,
      })
      const home = await w.client(w.viewer.user).client.sales.home({})
      expect(home.overdue.sales).toBe(3)
      expect(home.queue.promises).toEqual([])
    }))
})
