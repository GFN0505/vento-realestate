import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { priceListCharges, priceListPrices, priceLists, units, unitTypes } from '@/db/schema'
import { withRollback } from '@/test/db'
import {
  clearEncumbranceRow,
  createCustomRole,
  createEncumbrance,
  createMember,
  createParcel,
  createPriceList,
  createUnits,
  createUnitType,
  setOverride,
} from '@/test/factories'
import { salesWorld, TODAY } from './sales.test-world'

// The land block on Sales (plan §2, §11 "Block"): Land's rule read now (decision 0027), once per
// project, never written to a Sales table. A parcel the viewer can't see gives the type only.

async function world(tx: DbOrTx) {
  const w = await salesWorld(tx)
  const plot = await createParcel(tx, w.org, { entityId: w.victoria.id, name: 'Plot 22, Folu Ayo' })
  await tx.execute(sql`insert into project_parcels (organization_id, project_id, parcel_id,
    linked_by_user_id) values (${w.org.id}, ${w.vg.id}, ${plot.id}, ${w.org.owner.id})`)
  const type = await createUnitType(tx, w.org, w.vg)
  const { units: list } = await createUnits(tx, w.org, w.vg, { type, count: 3 })
  await createUnits(tx, w.org, w.vg, { type, numbers: ['B-01'], status: 'subscribed' })
  await createPriceList(tx, w.org, w.vg, {
    status: 'approved',
    effectiveFrom: TODAY,
    prices: [{ typeId: type.id, price: '25000000.00' }],
  })
  return { ...w, plot, type, list }
}

/** Every Sales row of the organization with its updated_at, to prove a block writes nothing. */
async function salesRows(tx: DbOrTx, organizationId: string) {
  return {
    units: await tx.select().from(units).where(eq(units.organizationId, organizationId)),
    types: await tx.select().from(unitTypes).where(eq(unitTypes.organizationId, organizationId)),
    lists: await tx.select().from(priceLists).where(eq(priceLists.organizationId, organizationId)),
    prices: await tx
      .select()
      .from(priceListPrices)
      .where(eq(priceListPrices.organizationId, organizationId)),
    charges: await tx
      .select()
      .from(priceListCharges)
      .where(eq(priceListCharges.organizationId, organizationId)),
  }
}

describe('the land block on units', () => {
  it('shows a caveat on the grid, list and sheet, and clearing it lifts it, Sales rows untouched', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const before = await salesRows(tx, w.org.id)
      const caveat = await createEncumbrance(tx, w.org, w.plot, { type: 'caveat' })
      const client = w.as(w.grace.user)
      const grid = await client.sales.units.grid({ projectId: w.vg.id })
      expect(grid.block).toEqual({
        encumbranceType: 'caveat',
        parcelId: w.plot.id,
        parcelName: 'Plot 22, Folu Ayo',
        reference: 'CV/LAG/2026/114',
      })
      expect(grid.counts).toMatchObject({ available: 0, blocked: 3, sold: 1 })
      const list = await client.sales.units.list({ projectId: w.vg.id, status: 'blocked' })
      expect(list.items.map((u) => [u.number, u.blocked])).toEqual([
        ['A-01', true],
        ['A-02', true],
        ['A-03', true],
      ])
      const sheet = await client.sales.units.get({ id: w.list[0]?.id ?? '' })
      expect(sheet).toMatchObject({ blocked: true, block: { encumbranceType: 'caveat' } })
      await clearEncumbranceRow(tx, caveat, {
        on: TODAY,
        by: w.org.owner,
        clearance: {
          documentId: caveat.evidence.document.id,
          versionId: caveat.evidence.version.id,
        },
      })
      const cleared = await client.sales.units.grid({ projectId: w.vg.id })
      expect(cleared).toMatchObject({ block: null, counts: { available: 3, blocked: 0 } })
      expect(await salesRows(tx, w.org.id)).toEqual(before)
    }))

  it('keeps sold units’ status on blocked land: only available ones read blocked', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await createEncumbrance(tx, w.org, w.plot, {
        type: 'court_order',
        reference: 'FHC/L/CS/1182/2026',
      })
      const sold = await w.as(w.grace.user).sales.units.list({ projectId: w.vg.id, status: 'sold' })
      expect(sold.items).toMatchObject([{ number: 'B-01', blocked: false }])
    }))

  it('gives the type only when the parcel is in a company the viewer can’t see', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await createEncumbrance(tx, w.org, w.plot, { type: 'caveat' })
      // Sales view without Land & title: the parcel stays with Land.
      const role = await createCustomRole(tx, w.org, {
        name: 'Sales desk',
        permissions: { sales: ['view'] },
      })
      const desk = await createMember(tx, w.org, { role: 'viewer', roleId: role.id })
      const grid = await w.as(desk.user).sales.units.grid({ projectId: w.vg.id })
      expect(grid.block).toEqual({
        encumbranceType: 'caveat',
        parcelId: null,
        parcelName: null,
        reference: null,
      })
    }))

  it('needs a parcel only while Land is available and the project has none', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const client = w.as(w.grace.user)
      expect((await client.sales.units.grid({ projectId: w.vg.id })).needsParcel).toBe(false)
      const type = await createUnitType(tx, w.org, w.pv)
      await createUnits(tx, w.org, w.pv, { type, numbers: ['B-01'] })
      expect((await client.sales.units.grid({ projectId: w.pv.id })).needsParcel).toBe(true)
      await setOverride(tx, w.org, { kind: 'release', key: 'land', enabled: false })
      expect((await client.sales.units.grid({ projectId: w.pv.id })).needsParcel).toBe(false)
    }))
})

describe('the Projects seam (plan risk 11)', () => {
  it('imports no service, so Projects and Land can use it without a cycle', () => {
    const source = readFileSync(join(import.meta.dirname, 'project-units.ts'), 'utf8')
    const imports = [...source.matchAll(/from '([^']+)'/g)].map((m) => m[1])
    expect(imports.filter((i) => i?.startsWith('@/modules') || i?.includes('service'))).toEqual([])
    const sql = readFileSync(join(import.meta.dirname, 'price-sql.ts'), 'utf8')
    expect(sql).not.toMatch(/from '@\/modules/)
  })
})
