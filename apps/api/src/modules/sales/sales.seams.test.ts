import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { withRollback } from '@/test/db'
import {
  createCustomRole,
  createEncumbrance,
  createMember,
  createParcel,
  createPriceList,
  createUnits,
  createUnitType,
  setOverride,
} from '@/test/factories'
import { addSixty, salesWorld, TODAY } from './sales.test-world'

// Where Sales touches Projects and Land (plan §2, §7, §11 "Projects touchpoints", "Land").

async function linked(tx: DbOrTx, w: Awaited<ReturnType<typeof salesWorld>>, project = w.vg) {
  const plot = await createParcel(tx, w.org, { entityId: w.victoria.id, name: 'Plot 22, Folu Ayo' })
  await tx.execute(sql`insert into project_parcels (organization_id, project_id, parcel_id,
    linked_by_user_id) values (${w.org.id}, ${project.id}, ${plot.id}, ${w.org.owner.id})`)
  return plot
}

const salesOff = (tx: DbOrTx, org: { id: string }) =>
  setOverride(tx, org, { kind: 'release', key: 'sales', enabled: false })

describe('projects.parcels.unlink and units (question 8)', () => {
  it('refuses unlinking a blocked parcel from a project with units', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const plot = await linked(tx, w)
      await createEncumbrance(tx, w.org, plot, { type: 'caveat' })
      await createUnits(tx, w.org, w.vg, { count: 2 })
      await expect(
        w.as(w.olumide.user).projects.parcels.unlink({ projectId: w.vg.id, parcelId: plot.id }),
      ).rejects.toMatchObject({
        message:
          'Plot 22, Folu Ayo has an active caveat. Clear it before unlinking it from a project with units.',
        data: { reason: 'parcel_blocks_units' },
      })
    }))

  it('still refuses with Sales unavailable while units exist', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const plot = await linked(tx, w)
      await createEncumbrance(tx, w.org, plot, { type: 'court_order' })
      await createUnits(tx, w.org, w.vg)
      await salesOff(tx, w.org)
      await expect(
        w.as(w.olumide.user).projects.parcels.unlink({ projectId: w.vg.id, parcelId: plot.id }),
      ).rejects.toMatchObject({ data: { reason: 'parcel_blocks_units' } })
    }))

  it('allows unlinking without units, or when the parcel isn’t blocked', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const client = w.as(w.olumide.user)
      const blocked = await linked(tx, w)
      await createEncumbrance(tx, w.org, blocked, { type: 'caveat' })
      await client.projects.parcels.unlink({ projectId: w.vg.id, parcelId: blocked.id })
      await createUnits(tx, w.org, w.pv)
      const open = await linked(tx, w, w.pv)
      await createEncumbrance(tx, w.org, open, { type: 'mortgage', blocksSales: false })
      await client.projects.parcels.unlink({ projectId: w.pv.id, parcelId: open.id })
    }))
})

describe('projects.update and the blocks units use (question 4)', () => {
  it('refuses removing an area units use, archived units included, and allows an unused one', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const type = await createUnitType(tx, w.org, w.vg)
      await createUnits(tx, w.org, w.vg, { type, count: 20, areaId: w.blocks.a.id })
      await createUnits(tx, w.org, w.vg, {
        type,
        numbers: ['C-01'],
        areaId: w.blocks.c.id,
        archived: true,
      })
      const client = w.as(w.kunle.user)
      const p = await client.projects.get({ id: w.vg.id })
      await expect(
        client.projects.update({
          id: w.vg.id,
          expectedVersion: p.version,
          areas: [{ id: w.blocks.b.id, name: 'Block B' }],
        }),
      ).rejects.toMatchObject({
        message: 'Block A has 20 units. Move them to another block first.',
        data: { reason: 'area_has_units' },
      })
      // Block C holds only an archived unit: restoring it must find its block, so it stays.
      await expect(
        client.projects.update({
          id: w.vg.id,
          expectedVersion: p.version,
          areas: [
            { id: w.blocks.a.id, name: 'Block A' },
            { id: w.blocks.b.id, name: 'Block B' },
          ],
        }),
      ).rejects.toMatchObject({
        message: 'Block C has 1 unit. Move them to another block first.',
        data: { reason: 'area_has_units' },
      })
      const kept = await client.projects.update({
        id: w.vg.id,
        expectedVersion: p.version,
        areas: [
          { id: w.blocks.a.id, name: 'Block A' },
          { id: w.blocks.c.id, name: 'Block C' },
        ],
      })
      expect(kept.areas.map((a) => a.name)).toEqual(['Block A', 'Block C'])
    }))
})

describe('projects.get units', () => {
  it('reads "Units 60 · 0 sold" for Sales viewers once units exist, else null', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const kunle = w.as(w.kunle.user)
      expect((await kunle.projects.get({ id: w.vg.id })).units).toBeNull()
      await addSixty(w)
      expect((await kunle.projects.get({ id: w.vg.id })).units).toEqual({ total: 60, sold: 0 })
      const role = await createCustomRole(tx, w.org, { permissions: { projects: ['view'] } })
      const engineer = await createMember(tx, w.org, { role: 'viewer', roleId: role.id })
      expect((await w.as(engineer.user).projects.get({ id: w.vg.id })).units).toBeNull()
      await salesOff(tx, w.org)
      expect((await kunle.projects.get({ id: w.vg.id })).units).toBeNull()
    }))

  it('hides Sales events from a project’s Activity without Sales view', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      await addSixty(w)
      const kunle = await w.as(w.kunle.user).projects.activity({ id: w.vg.id })
      expect(kunle.items.map((e) => e.what)).toContain('Added 60 units, A-01 to C-20')
      const role = await createCustomRole(tx, w.org, { permissions: { projects: ['view'] } })
      const engineer = await createMember(tx, w.org, { role: 'viewer', roleId: role.id })
      const hidden = await w.as(engineer.user).projects.activity({ id: w.vg.id })
      expect(hidden.items.some((e) => e.action.startsWith('sales.'))).toBe(false)
    }))
})

describe('land.home unitsBlocked', () => {
  async function world(tx: DbOrTx) {
    const w = await salesWorld(tx)
    const plot = await linked(tx, w)
    await createEncumbrance(tx, w.org, plot, { type: 'caveat' })
    const type = await createUnitType(tx, w.org, w.vg, {
      name: 'Plot',
      kind: 'plot',
      sizeSqm: '600',
    })
    await createUnits(tx, w.org, w.vg, { type, count: 24 })
    await createUnits(tx, w.org, w.vg, { type, numbers: ['X-01'] })
    await createPriceList(tx, w.org, w.vg, {
      status: 'approved',
      effectiveFrom: TODAY,
      prices: [{ typeId: type.id, price: '25000000.00' }],
    })
    const ngozi = await createMember(tx, w.org, { role: 'land_legal', name: 'Ngozi Adeyemi' })
    return { ...w, ngozi }
  }

  it('counts available units on blocked land in view, valued at list prices', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const client = w.as(w.ngozi.user)
      const home = await client.land.home({})
      expect(home.encumbrances.unitsBlocked).toEqual({
        count: 25,
        value: '625000000.00',
        unpriced: 0,
      })
      const parkview = await client.land.home({ entityId: w.parkview.id })
      expect(parkview.encumbrances.unitsBlocked).toEqual({ count: 0, value: '0.00', unpriced: 0 })
    }))

  it('is null without Sales view or with Sales unavailable', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const role = await createCustomRole(tx, w.org, { permissions: { land: ['view'] } })
      const clerk = await createMember(tx, w.org, { role: 'viewer', roleId: role.id })
      expect((await w.as(clerk.user).land.home({})).encumbrances.unitsBlocked).toBeNull()
      await salesOff(tx, w.org)
      expect((await w.as(w.ngozi.user).land.home({})).encumbrances.unitsBlocked).toBeNull()
    }))
})
