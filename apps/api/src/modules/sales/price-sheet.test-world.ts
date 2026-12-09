import { eq } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { projectParcels, unitTypes } from '@/db/schema'
import { createParcel, createPriceList, createUnits, createUnitType } from '@/test/factories'
import { salesWorld, TODAY } from './sales.test-world'

// The price sheet tests' world (plan §11): Victoria Gardens Phase 2 with 3-bed terraces A-01–A-04
// (A-04 sold) and 4-bed terraces C-01–C-02, an approved list (A-01 at its own corner price), and
// Parkview with units but no list yet. Both projects stand on a linked parcel (with Land on, a
// project without one sells nothing). Unit numbers are distinctive ("A-0x", "C-0x") so a test
// can prove none reaches a buyer's output.

export async function priceSheetWorld(tx: DbOrTx) {
  const w = await salesWorld(tx)
  const plot = await createParcel(tx, w.org, { entityId: w.victoria.id, name: 'Plot 22, Folu Ayo' })
  const pvPlot = await createParcel(tx, w.org, { entityId: w.parkview.id, name: 'Parkview land' })
  await tx.insert(projectParcels).values([
    {
      organizationId: w.org.id,
      projectId: w.vg.id,
      parcelId: plot.id,
      linkedByUserId: w.org.owner.id,
    },
    {
      organizationId: w.org.id,
      projectId: w.pv.id,
      parcelId: pvPlot.id,
      linkedByUserId: w.org.owner.id,
    },
  ])
  const t3 = await createUnitType(tx, w.org, w.vg, { name: '3-bed terrace', sizeSqm: '180.00' })
  const t4 = await createUnitType(tx, w.org, w.vg, {
    name: '4-bed terrace',
    bedrooms: 4,
    sizeSqm: '220.00',
  })
  await tx.update(unitTypes).set({ finishState: 'semi_finished' }).where(eq(unitTypes.id, t3.id))
  await tx.update(unitTypes).set({ finishState: 'finished' }).where(eq(unitTypes.id, t4.id))
  const a = await createUnits(tx, w.org, w.vg, {
    type: t3,
    numbers: ['A-01', 'A-02', 'A-03'],
    areaId: w.blocks.a.id,
  })
  await createUnits(tx, w.org, w.vg, {
    type: t3,
    numbers: ['A-04'],
    areaId: w.blocks.a.id,
    status: 'subscribed',
  })
  await createUnits(tx, w.org, w.vg, { type: t4, numbers: ['C-01', 'C-02'], areaId: w.blocks.c.id })
  const corner = a.units.find((u) => u.number === 'A-01')
  const list = await createPriceList(tx, w.org, w.vg, {
    status: 'approved',
    effectiveFrom: TODAY,
    prices: [
      { typeId: t3.id, price: '85000000.00' },
      { typeId: t4.id, price: '98000000.00' },
    ],
    unitPrices: corner ? [{ unitId: corner.id, price: '90000000.00' }] : [],
  })
  const pvType = await createUnitType(tx, w.org, w.pv, { name: '3-bed flat', kind: 'flat' })
  await createUnits(tx, w.org, w.pv, { type: pvType, numbers: ['B-01', 'B-02'] })
  return { ...w, t3, t4, list, plot }
}

export type PriceSheetWorld = Awaited<ReturnType<typeof priceSheetWorld>>

/** Words a buyer's output must never carry: unit numbers, sizes, blocks, the Vento mark. */
export const NEVER_PUBLIC = [
  'A-01',
  'A-02',
  'A-03',
  'A-04',
  'C-01',
  'C-02',
  'Block A',
  'Block C',
  '180',
  '220',
  'm²',
  'sqm',
]
export const VENTO_MARK = ['Vento Real Estate', 'vento real estate', 'Powered by', 'powered by']
