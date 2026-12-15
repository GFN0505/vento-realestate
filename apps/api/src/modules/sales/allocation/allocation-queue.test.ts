import { describe, expect, it } from 'vitest'
import { salesHome } from '@/modules/sales/sales-home.service'
import { withRollback } from '@/test/db'
import { createUnits, type TestUser } from '@/test/factories'
import { allocationWorld, TO_FIFTY } from './allocation.test-world'

// Home's "Ready for allocation" queue (slice 6 plan §5 and §8): only for Sales edit, within
// scope and the filters, oldest activation first, five shown and the rest counted.

type HomeInput = { entityId?: string; projectId?: string }
const all: HomeInput = {}

describe('Home: ready for allocation', { timeout: 60_000 }, () => {
  it('lists ready sales oldest first, five shown and the rest counted', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      await w.pay(TO_FIFTY)
      const extra = ['A-05', 'A-06', 'A-07', 'A-08', 'A-09', 'A-10']
      await createUnits(tx, w.org, w.vg, { type: w.t3, numbers: extra, areaId: w.blocks.a.id })
      const more: string[] = []
      for (const [i, unit] of ['A-03', ...extra.slice(0, 5)].entries()) {
        const sub = await w.offer(unit, i % 2 ? w.adaeze.id : w.chidi.id)
        await w.record(w.tunde.user, sub, '42500000.00')
        more.push(sub)
      }
      // One more, active but below the threshold: never listed.
      const below = await w.offer('A-10', w.chidi.id)
      await w.record(w.tunde.user, below, '25500000.00')

      const home = await salesHome(await w.ctxOf(w.grace.user), all)
      expect(home.queue.allocations).toHaveLength(5)
      expect(home.queue.allocationsMore).toBe(2)
      expect(home.queue.allocations[0]).toEqual({
        subscriptionId: w.sub,
        number: expect.stringMatching(/^SUB-\d{4}$/),
        unitNumber: 'A-02',
        projectName: 'Victoria Gardens Phase 2',
        buyerName: 'Adaeze Okonkwo',
        percentPaid: 50,
      })
      const ids = home.queue.allocations.map((a) => a.subscriptionId)
      expect(ids).toEqual([w.sub, ...more.slice(0, 4)])
      expect(ids).not.toContain(below)

      // Allocated leaves the queue.
      await w.allocate({ emailLetter: false })
      const after = await salesHome(await w.ctxOf(w.grace.user), all)
      expect(after.queue.allocations.map((a) => a.subscriptionId)).toEqual(more.slice(0, 5))
      expect(after.queue.allocationsMore).toBe(1)
    }))

  it('is empty without Sales edit, outside scope and under another filter', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      await w.pay(TO_FIFTY)
      const queueOf = async (user: TestUser, input: HomeInput = all) =>
        (await salesHome(await w.ctxOf(user), input)).queue
      expect((await queueOf(w.grace.user)).allocations).toHaveLength(1)
      for (const user of [w.viewer.user, w.aisha.user, w.funmi.user]) {
        expect(await queueOf(user), user.name).toMatchObject({
          allocations: [],
          allocationsMore: 0,
        })
      }
      expect((await queueOf(w.grace.user, { entityId: w.parkview.id })).allocations).toEqual([])
      expect((await queueOf(w.grace.user, { projectId: w.pv.id })).allocations).toEqual([])
      expect(
        (await queueOf(w.grace.user, { entityId: w.victoria.id, projectId: w.vg.id })).allocations,
      ).toHaveLength(1)
    }))

  it('follows a raised threshold', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      await w.pay(TO_FIFTY)
      const settings = w.as(w.org.owner).client.sales.settings
      const now = await settings.get({})
      await settings.update({
        expectedVersion: now.version,
        discountLimitPercent: now.discountLimitPercent,
        allocationThresholdPercent: 60,
      })
      const home = await salesHome(await w.ctxOf(w.grace.user), all)
      expect(home.queue.allocations).toEqual([])
      expect((await w.detail()).allocation).toMatchObject({
        state: 'not_ready',
        reasonText: '50% paid · allocation from 60%',
      })
    }))
})
