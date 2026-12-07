import { addDays } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { createPriceList, createUnits, createUnitType } from '@/test/factories'
import { IN_8_WEEKS, salesWorld, TODAY } from './sales.test-world'

// How units read (plan §11 "Prices"): list price = the unit's own price on the current list,
// else its type's, else none; the grid's counts and chips; the unit's price history.

async function world(tx: Parameters<typeof salesWorld>[0]) {
  const w = await salesWorld(tx)
  const t3 = await createUnitType(tx, w.org, w.vg)
  const t4 = await createUnitType(tx, w.org, w.vg, { name: '4-bed terrace', sizeSqm: '220.00' })
  const { units: aUnits } = await createUnits(tx, w.org, w.vg, {
    type: t3,
    numbers: ['A-01', 'A-02'],
    areaId: w.blocks.a.id,
  })
  const { units: cUnits } = await createUnits(tx, w.org, w.vg, {
    type: t4,
    numbers: ['C-01'],
    areaId: w.blocks.c.id,
  })
  const [a01, a02] = aUnits
  const [c01] = cUnits
  if (!a01 || !a02 || !c01) throw new Error('units missing')
  return { ...w, t3, t4, a01, a02, c01, client: w.as(w.grace.user) }
}

describe('list prices', () => {
  it('reads the unit’s own price, else its type’s, else No price', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await createPriceList(tx, w.org, w.vg, {
        status: 'approved',
        effectiveFrom: addDays(TODAY, -30),
        prices: [{ typeId: w.t3.id, price: '85000000.00' }],
        unitPrices: [{ unitId: w.a01.id, price: '90000000.00' }],
      })
      const grid = await w.client.sales.units.grid({ projectId: w.vg.id })
      expect(grid.items.map((u) => [u.number, u.listPrice, u.priceSource])).toEqual([
        ['A-01', '90000000.00', 'unit'],
        ['A-02', '85000000.00', 'type'],
        ['C-01', null, null],
      ])
      expect(grid.counts).toMatchObject({ total: 3, available: 3, noPrice: 1, blocked: 0 })
      expect(grid.currentList).toMatchObject({ name: 'Phase 2 prices' })
      const noPrice = await w.client.sales.units.grid({ projectId: w.vg.id, status: 'no_price' })
      expect(noPrice.items.map((u) => u.number)).toEqual(['C-01'])
    }))

  it('ignores drafts and scheduled lists, and reads the price history with phases', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await createPriceList(tx, w.org, w.vg, {
        name: 'Phase 1 prices',
        status: 'approved',
        effectiveFrom: addDays(TODAY, -90),
        prices: [{ typeId: w.t3.id, price: '78000000.00' }],
      })
      await createPriceList(tx, w.org, w.vg, {
        status: 'approved',
        effectiveFrom: TODAY,
        prices: [{ typeId: w.t3.id, price: '85000000.00' }],
      })
      await createPriceList(tx, w.org, w.vg, {
        name: 'Phase 3 prices',
        status: 'approved',
        effectiveFrom: IN_8_WEEKS,
        prices: [{ typeId: w.t3.id, price: '92000000.00' }],
      })
      await createPriceList(tx, w.org, w.vg, {
        name: 'Phase 4 prices',
        prices: [{ typeId: w.t3.id, price: '99000000.00' }],
      })
      const unit = await w.client.sales.units.get({ id: w.a02.id })
      expect(unit).toMatchObject({
        listPrice: '85000000.00',
        currentList: { name: 'Phase 2 prices' },
      })
      expect(unit.priceHistory.map((h) => [h.name, h.phase, h.price])).toEqual([
        ['Phase 3 prices', 'scheduled', '92000000.00'],
        ['Phase 2 prices', 'current', '85000000.00'],
        ['Phase 1 prices', 'superseded', '78000000.00'],
      ])
    }))
})

describe('sales.units.grid', () => {
  it('groups by block order, filters by type, and says what the viewer may do', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const grid = await w.client.sales.units.grid({ projectId: w.vg.id, typeId: w.t4.id })
      expect(grid).toMatchObject({
        total: 1,
        project: { name: 'Victoria Gardens Phase 2', entityName: 'Victoria Gardens Dev. Ltd' },
        areas: [{ name: 'Block A' }, { name: 'Block B' }, { name: 'Block C' }],
        can: { create: true, edit: true, delete: false },
        block: null,
        needsParcel: true,
      })
      expect(grid.types.map((t) => t.name)).toEqual(['3-bed terrace', '4-bed terrace'])
      const viewer = await w.as(w.viewer.user).sales.units.grid({ projectId: w.vg.id })
      expect(viewer.can).toEqual({ create: false, edit: false, delete: false })
    }))

  it('counts reserved, sold and not released units apart', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await createUnits(tx, w.org, w.vg, { type: w.t3, numbers: ['B-01'], status: 'reserved' })
      await createUnits(tx, w.org, w.vg, { type: w.t3, numbers: ['B-02'], status: 'subscribed' })
      await createUnits(tx, w.org, w.vg, { type: w.t3, numbers: ['B-03'], status: 'allocated' })
      await createUnits(tx, w.org, w.vg, { type: w.t3, numbers: ['B-04'], status: 'not_released' })
      const grid = await w.client.sales.units.grid({ projectId: w.vg.id, status: 'sold' })
      expect(grid.items.map((u) => u.number)).toEqual(['B-02', 'B-03'])
      expect(grid.counts).toEqual({
        total: 7,
        available: 3,
        reserved: 1,
        sold: 2,
        notReleased: 1,
        blocked: 0,
        noPrice: 3,
      })
    }))
})

describe('sales.units.list', () => {
  it('searches numbers in any case, sorts by price with unpriced last', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await createPriceList(tx, w.org, w.vg, {
        status: 'approved',
        effectiveFrom: TODAY,
        prices: [{ typeId: w.t3.id, price: '85000000.00' }],
        unitPrices: [{ unitId: w.a01.id, price: '90000000.00' }],
      })
      const found = await w.client.sales.units.list({ q: 'a-0', pageSize: 5 })
      expect(found.items.map((u) => u.number)).toEqual(['A-01', 'A-02'])
      const byPrice = await w.client.sales.units.list({ sort: 'price', dir: 'desc' })
      expect(byPrice.items.map((u) => u.number)).toEqual(['A-01', 'A-02', 'C-01'])
      expect(byPrice.items[0]).toMatchObject({
        project: { name: 'Victoria Gardens Phase 2' },
        area: { name: 'Block A' },
        type: { name: '3-bed terrace' },
        sizeSqm: '180.00',
        blocked: false,
      })
      expect(byPrice.counts).toMatchObject({ total: 3, noPrice: 1 })
    }))

  it('follows the company filter and gives an empty list outside scope', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await createUnits(tx, w.org, w.pv, { numbers: ['B-01'] })
      const all = await w.client.sales.units.list({})
      expect(all.total).toBe(4)
      const parkview = await w.client.sales.units.list({ entityId: w.parkview.id })
      expect(parkview.items.map((u) => u.number)).toEqual(['B-01'])
      const funmi = w.as(w.funmi.user)
      expect((await funmi.sales.units.list({})).items.map((u) => u.number)).toEqual(['B-01'])
      expect((await funmi.sales.units.list({ entityId: w.victoria.id })).total).toBe(0)
      expect((await funmi.sales.units.list({ projectId: w.vg.id })).total).toBe(0)
    }))
})
