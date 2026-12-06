import { Decimal } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { createBoqItem, createProject, createPurchaseOrder, setOverride } from '@/test/factories'
import { phaseCosts } from './phase-costs'
import { procurementWorld } from './procurement.test-world'

// The costs seam filled (plan §5 hooks 1 and 2): committed is what approved and partly received
// POs still expect, per line's own phase, before VAT; drafts, cancelled and closed POs don't
// count; actual stays ₦0 until goods received (PR 6). Home's *Budget variance* orders by overrun
// in SQL. Without purchasing every figure is ₦0 and `costsFrom` is `none`.

describe('committed cost through the seam', () => {
  it('counts approved POs per phase before VAT, never drafts, cancelled or closed ones', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const ctx = await w.ctxOf(w.kunle.user)
      await createPurchaseOrder(tx, w.org, w.vg, w.bua, {
        status: 'approved',
        lines: [
          { phase: 'substructure', quantity: '2000', rate: '9800' },
          {
            phase: 'roofing',
            description: 'Roofing sheets',
            unit: 'sheet',
            quantity: '10',
            rate: '7500.55',
          },
        ],
      })
      await createPurchaseOrder(tx, w.org, w.vg, w.bua, { lines: [{ quantity: '1' }] })
      await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'cancelled' })
      await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'closed' })
      const costs = await phaseCosts(tx, ctx, [w.vg.id])
      expect(costs.get(w.vg.phaseOf('substructure').id)).toEqual({
        committed: '19600000.00',
        actual: '0.00',
      })
      expect(costs.get(w.vg.phaseOf('roofing').id)?.committed).toBe('75005.50')
      const budget = await w.as(w.kunle.user).projects.budget.get({ projectId: w.vg.id })
      expect(budget.totals).toMatchObject({ committed: '19675005.50', actual: '0.00' })
      expect(budget.costsFrom).toBe('purchasing')
      const detail = await w.as(w.kunle.user).projects.get({ id: w.vg.id })
      expect(detail.costs).toMatchObject({ committed: '19675005.50', actual: '0.00' })
    }))

  it('sums 200 lines to the kobo, project total equal to the phases', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const lines = Array.from({ length: 100 }, (_, i) => ({
        phase: i % 2 ? ('roofing' as const) : ('substructure' as const),
        description: `Line ${i + 1}`,
        unit: 'nr',
        quantity: `${(i % 7) + 1}.${String(i).padStart(3, '0').slice(-3)}`,
        rate: `${1000 + i}.${String((i * 37) % 100).padStart(2, '0')}`,
      }))
      const a = await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'approved', lines })
      const b = await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'approved', lines })
      const costs = await phaseCosts(tx, await w.ctxOf(w.kunle.user), [w.vg.id])
      const total = [...costs.values()].reduce((s, c) => s.plus(c.committed), new Decimal(0))
      expect(total.toFixed(2)).toBe(new Decimal(a.subtotal).plus(b.subtotal).toFixed(2))
    }))

  it('reads ₦0 and none without purchasing, the data kept', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'approved' })
      await setOverride(tx, w.org, { kind: 'release', key: 'projects.procurement', enabled: false })
      const budget = await w.as(w.kunle.user).projects.budget.get({ projectId: w.vg.id })
      expect(budget).toMatchObject({ costsFrom: 'none', totals: { committed: '0.00' } })
      const detail = await w.as(w.kunle.user).projects.get({ id: w.vg.id })
      expect(detail.costs).toMatchObject({ committed: '0.00', actual: '0.00' })
      const home = await w.as(w.kunle.user).projects.home({ view: 'pm' })
      expect(home.pm?.procurement).toBeNull()
      // Every purchasing procedure reads as missing (plan §6 *Flag behaviour*).
      await expect(w.as(w.kunle.user).projects.po.list({})).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(w.as(w.kunle.user).projects.requests.list({})).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))
})

describe('Budget variance on Home', () => {
  it('puts a seventh, smallest project that overran first, ordered in SQL', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      // Six projects with large budgets and nothing spent…
      for (let i = 0; i < 6; i++) {
        const p = await createProject(tx, w.org, {
          entityId: w.victoria.id,
          name: `Estate ${i + 1}`,
          status: 'in_construction',
        })
        await createBoqItem(tx, w.org, p, { quantity: '1000', rate: `${900000 + i * 1000}` })
      }
      // …and a small one with a ₦1,000,000 budget and ₦19,600,000 ordered.
      const small = await createProject(tx, w.org, {
        entityId: w.victoria.id,
        name: 'Gatehouse',
        status: 'in_construction',
      })
      await createBoqItem(tx, w.org, small, {
        phase: 'substructure',
        quantity: '1',
        rate: '1000000',
      })
      await createPurchaseOrder(tx, w.org, small, w.bua, { status: 'approved' })
      const home = await w.as(w.org.owner).projects.home({ view: 'executive' })
      const first = home.executive?.budget?.items[0]
      expect(first).toMatchObject({
        name: 'Gatehouse',
        budget: '1000000.00',
        spent: '19600000.00',
        overBy: '18600000.00',
      })
      expect(home.executive?.budget?.items).toHaveLength(6)
    }))
})
