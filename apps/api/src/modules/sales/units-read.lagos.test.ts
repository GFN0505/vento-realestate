import { afterEach, describe, expect, it, vi } from 'vitest'
import { withRollback } from '@/test/db'
import { createPriceList, createUnits, createUnitType } from '@/test/factories'
import { salesWorld } from './sales.test-world'

// The read path (not just the SQL fragment) at Lagos midnight: a list dated tomorrow in Lagos
// prices units from 23:00 UTC today (decision 0040). Only Date is faked, so the database works.

afterEach(() => vi.useRealTimers())

async function seeded(tx: Parameters<typeof salesWorld>[0]) {
  const w = await salesWorld(tx)
  const type = await createUnitType(tx, w.org, w.vg)
  const {
    units: [unit],
  } = await createUnits(tx, w.org, w.vg, { type, numbers: ['A-01'] })
  await createPriceList(tx, w.org, w.vg, {
    name: 'Phase 1 prices',
    status: 'approved',
    effectiveFrom: '2026-11-01',
    prices: [{ typeId: type.id, price: '85000000.00' }],
  })
  await createPriceList(tx, w.org, w.vg, {
    name: 'Phase 2 prices',
    status: 'approved',
    effectiveFrom: '2026-12-01',
    prices: [{ typeId: type.id, price: '92000000.00' }],
  })
  return { w, unitId: unit?.id ?? '' }
}

const at = (iso: string) => vi.useFakeTimers({ toFake: ['Date'], now: new Date(iso) })

describe('list prices at Lagos midnight', () => {
  it('still reads the old price at 22:59 UTC and the new one from 23:00 UTC', () =>
    withRollback(async (tx) => {
      const { w, unitId } = await seeded(tx)
      const client = w.as(w.grace.user)
      at('2026-11-30T22:59:59Z')
      const before = await client.sales.units.get({ id: unitId })
      at('2026-11-30T23:00:00Z')
      const after = await client.sales.units.get({ id: unitId })
      expect([before.listPrice, after.listPrice]).toEqual(['85000000.00', '92000000.00'])
    }))

  it('moves the grid, the list and the Home value together at that instant', () =>
    withRollback(async (tx) => {
      const { w } = await seeded(tx)
      const client = w.as(w.grace.user)
      at('2026-11-30T23:30:00Z')
      const grid = await client.sales.units.grid({ projectId: w.vg.id })
      const list = await client.sales.units.list({ projectId: w.vg.id })
      const home = await client.sales.home({ projectId: w.vg.id })
      expect(grid.items[0]?.listPrice).toBe('92000000.00')
      expect(grid.currentList?.name).toBe('Phase 2 prices')
      expect(list.items[0]?.listPrice).toBe('92000000.00')
      expect(home.unitsAvailable).toMatchObject({ count: 1, value: '92000000.00', unpriced: 0 })
    }))

  it('keeps the old list on the same UTC day before Lagos midnight', () =>
    withRollback(async (tx) => {
      const { w } = await seeded(tx)
      at('2026-11-30T12:00:00Z')
      const grid = await w.as(w.grace.user).sales.units.grid({ projectId: w.vg.id })
      expect(grid.currentList?.name).toBe('Phase 1 prices')
    }))
})
