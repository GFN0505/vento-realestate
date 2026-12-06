import { Decimal } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import {
  createBoqItem,
  createMaterialRequest,
  createProject,
  createPurchaseOrder,
  setOverride,
} from '@/test/factories'
import { reverseGoods } from './goods.service'
import { phaseCosts } from './phase-costs'
import { closePo } from './po.service'
import { procurementWorld, receive } from './procurement.test-world'

// The costs seam filled (plan §5 hooks 1 and 2): committed is what approved and partly received
// POs still expect, per line's own phase, before VAT; drafts, cancelled and closed POs don't
// count. Actual is goods received at PO rates, not reversed. Home's *Budget variance* orders by
// overrun in SQL. Without purchasing every figure is ₦0 and `costsFrom` is `none`.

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

describe('goods received through the seam', () => {
  it('moves what arrived from committed to actual per phase; reversals and closing settle it', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const ctx = await w.ctxOf(w.kunle.user)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, {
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
      const [cement, sheets] = po.lines
      const got = await receive(w, po, {
        lines: [
          { poLineId: cement?.id ?? '', accepted: '1200' },
          { poLineId: sheets?.id ?? '', accepted: '3.5' },
        ],
      })
      const sub = w.vg.phaseOf('substructure').id
      const roof = w.vg.phaseOf('roofing').id
      let costs = await phaseCosts(tx, ctx, [w.vg.id])
      expect(costs.get(sub)).toEqual({ committed: '7840000.00', actual: '11760000.00' })
      // 6.5 × 7,500.55 = 48,753.575 → 48,753.58; 3.5 × 7,500.55 = 26,251.925 → 26,251.93.
      expect(costs.get(roof)).toEqual({ committed: '48753.58', actual: '26251.93' })
      await reverseGoods(ctx, { id: got.receipt.id, reason: 'Entered on the wrong PO' })
      costs = await phaseCosts(tx, ctx, [w.vg.id])
      expect(costs.get(sub)).toEqual({ committed: '19600000.00', actual: '0.00' })
      await receive(w, po, { lines: [{ poLineId: cement?.id ?? '', accepted: '500' }] })
      await closePo(ctx, { id: po.id, reason: 'Vendor out of stock' })
      costs = await phaseCosts(tx, ctx, [w.vg.id])
      expect(costs.get(sub)).toEqual({ committed: '0.00', actual: '4900000.00' })
      expect(costs.get(roof)).toEqual({ committed: '0.00', actual: '0.00' })
      const budget = await w.as(w.kunle.user).projects.budget.get({ projectId: w.vg.id })
      expect(budget.totals).toMatchObject({ committed: '0.00', actual: '4900000.00' })
    }))

  it('shows the BoQ’s Used and what’s left to order, closed POs counting what arrived', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, {
        status: 'approved',
        lines: [{ boqItemId: w.cementItem.id, quantity: '2000' }],
      })
      const mr = await createMaterialRequest(tx, w.org, w.vg, {
        lines: [{ boqItemId: w.cementItem.id }],
      })
      const left = async () =>
        (await w.as(w.kunle.user).projects.requests.get({ id: mr.id })).lines[0]?.quantityLeft
      expect(await left()).toBe('16400.000')
      await receive(w, po, { lines: [{ poLineId: po.lines[0]?.id ?? '', accepted: '1200' }] })
      const boq = await w.as(w.kunle.user).projects.boq.list({ projectId: w.vg.id })
      expect(boq.items.find((i) => i.id === w.cementItem.id)?.used).toEqual({
        quantity: '1200.000',
        percent: '6.5',
      })
      await closePo(await w.ctxOf(w.kunle.user), { id: po.id, reason: 'Vendor out of stock' })
      expect(await left()).toBe('17200.000')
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

  it('counts goods received as spent, after the PO stops being committed', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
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
      const po = await createPurchaseOrder(tx, w.org, small, w.bua, { status: 'approved' })
      const got = await receive(w, po)
      expect(got.po.status).toBe('received')
      const home = await w.as(w.org.owner).projects.home({ view: 'executive' })
      expect(home.executive?.budget?.items[0]).toMatchObject({
        name: 'Gatehouse',
        spent: '19600000.00',
        overBy: '18600000.00',
      })
    }))
})
