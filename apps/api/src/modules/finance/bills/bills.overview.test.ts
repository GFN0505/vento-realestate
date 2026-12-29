import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { createMember, setOverride } from '@/test/factories'
import { financeOverview } from '../overview.service'
import { rulesWorld, sentAndApproved } from './bills.approve.test-world'

// The You owe tile (Finance slice 8 plan §5): approved bills due within 7 days of the day or
// overdue, per company. A draft or waiting bill owes nothing yet; a member limited to projects,
// and an organization without vendor bills, get no tile.

const T = { timeout: 120_000 }

describe('You owe', () => {
  it('counts an approved bill due this week, then overdue, per company', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const ctx = await w.ctx(w.org.owner)
      // Due 9 Jan 2027: not yet within the week on 1 Jan; due this week on 5 Jan; late on 10 Jan.
      await sentAndApproved(w, tx)
      expect((await financeOverview(ctx, {}, '2027-01-01')).youOwe).toMatchObject({
        amountNgn: '0.00',
        count: 0,
        dueLater: { amountNgn: '21070000.00', count: 1 },
        byEntity: [],
      })
      expect((await financeOverview(ctx, {}, '2027-01-05')).youOwe).toEqual({
        amountNgn: '21070000.00',
        count: 1,
        dueThisWeek: { amountNgn: '21070000.00', count: 1 },
        overdue: { amountNgn: '0.00', count: 0 },
        dueLater: null,
        byEntity: [
          {
            entityId: w.victoria.id,
            name: 'Victoria Gardens Dev. Ltd',
            amountNgn: '21070000.00',
            count: 1,
          },
        ],
      })
      expect((await financeOverview(ctx, {}, '2027-01-10')).youOwe).toMatchObject({
        dueThisWeek: { amountNgn: '0.00', count: 0 },
        overdue: { amountNgn: '21070000.00', count: 1 },
      })
      expect(
        (await financeOverview(ctx, { entityId: w.parkview.id }, '2027-01-10')).youOwe,
      ).toMatchObject({ amountNgn: '0.00', count: 0 })
    }),
  )

  it('due later follows You owe’s scope: the company filter and the member’s companies', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      await sentAndApproved(w, tx)
      const day = '2027-01-01'
      const owner = await w.ctx(w.org.owner)
      expect((await financeOverview(owner, { entityId: w.victoria.id }, day)).youOwe).toMatchObject(
        {
          dueLater: { amountNgn: '21070000.00', count: 1 },
        },
      )
      expect(
        (await financeOverview(owner, { entityId: w.parkview.id }, day)).youOwe?.dueLater,
      ).toBeNull()
      const elsewhere = await createMember(tx, w.org, {
        role: 'finance',
        entityIds: [w.parkview.id],
      })
      expect((await financeOverview(await w.ctx(elsewhere.user), {}, day)).youOwe).toMatchObject({
        amountNgn: '0.00',
        dueLater: null,
        byEntity: [],
      })
    }),
  )

  it('a draft owes nothing; no tile for a project-limited member or without bills', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      await w.client().finance.bills.create(w.poBill())
      const owner = await w.ctx(w.org.owner)
      expect((await financeOverview(owner, {}, '2027-01-10')).youOwe?.count).toBe(0)
      const site = await createMember(tx, w.org, {
        role: 'finance',
        projectIds: [w.project.id],
      })
      expect((await financeOverview(await w.ctx(site.user), {}, '2027-01-10')).youOwe).toBe(
        undefined,
      )
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.vendor_bills', enabled: false })
      expect((await financeOverview(await w.ctx(w.org.owner), {}, '2027-01-10')).youOwe).toBe(
        undefined,
      )
    }),
  )
})
