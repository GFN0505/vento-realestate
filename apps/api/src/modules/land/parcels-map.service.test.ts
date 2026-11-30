import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { withRollback } from '@/test/db'
import {
  createBoundary,
  createCoordinateSystem,
  createEncumbrance,
  createMember,
  createParcel,
} from '@/test/factories'
import { squareBeacons } from './boundary.test-world'
import { beaconsAround } from './geo/reproject'
import { type LandWorld, landWorld } from './land.test-world'

async function world(tx: DbOrTx) {
  const w = await landWorld(tx)
  const system = await createCoordinateSystem(tx)
  /** A parcel with a 100 m square boundary at [lng, lat]. */
  const mapped = async (
    centre: [number, number],
    options: Parameters<typeof createParcel>[2] = {},
  ) => {
    const parcel = await createParcel(tx, w.org, { entityId: w.lekki.id, ...options })
    await createBoundary(tx, w.org, parcel, { system, beacons: squareBeacons(system, centre, 100) })
    return parcel
  }
  return { ...w, system, mapped }
}

async function golden(w: Awaited<ReturnType<typeof world>>, tx: DbOrTx) {
  const plot22 = await w.mapped([3.792, 6.468], {
    acquisitionCost: '840000000.00',
    seller: 'Adeyemi family',
  })
  const victoria = await w.mapped([3.581, 6.469], {
    name: 'Victoria Gardens tract',
    status: 'titled',
  })
  const parkview = await w.mapped([3.387, 6.556], {
    name: 'Parkview Block B',
    entityId: w.parkview.id,
  })
  const epe = await createParcel(tx, w.org, {
    entityId: w.lekki.id,
    name: 'Epe farmland',
    status: 'prospect',
  })
  await createEncumbrance(tx, w.org, plot22, { claimant: 'Ogunleye family' })
  return { plot22, victoria, parkview, epe }
}

const names = async (
  client: LandWorld['client'],
  input: Parameters<LandWorld['client']['land']['parcels']['map']>[0],
) => (await client.land.parcels.map(input)).items.map((f) => f.name)

describe('land.parcels.map', () => {
  it('lists parcels with a boundary by reference, light, with the extent and those without one', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { plot22 } = await golden(w, tx)
      const map = await w.client.land.parcels.map({})
      expect(map).toMatchObject({ page: 1, pageSize: 200, total: 3, withoutBoundary: 1 })
      expect(map.items.map((f) => f.reference)).toEqual(['P-0001', 'P-0002', 'P-0003'])
      expect(map.items[0]).toMatchObject({
        id: plot22.id,
        name: 'Plot 22, Folu Ayo',
        sizeSqm: '42000.00',
        encumbrance: { blocked: true, encumbered: true },
        currentStage: { type: 'survey_plan', status: 'not_started' },
        inProgress: false,
      })
      expect(Object.keys(map.items[0] ?? {}).sort()).toEqual([
        'area',
        'centroid',
        'currentStage',
        'encumbrance',
        'id',
        'inProgress',
        'lga',
        'name',
        'reference',
        'ring',
        'sizeSqm',
        'status',
      ])
      const text = JSON.stringify(map)
      for (const secret of ['840000000', 'Adeyemi family', 'Ogunleye family'])
        expect(text).not.toContain(secret)
      const [west, south, east, north] = map.extent ?? []
      expect(west).toBeCloseTo(3.387, 2)
      expect(east).toBeCloseTo(3.793, 2)
      expect(south).toBeCloseTo(6.468, 2)
      expect(north).toBeCloseTo(6.557, 2)
    }))

  it('says in progress exactly as the list’s chip does, an earlier granted stage included', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      // Survey plan granted, the gazette not started: the current stage reads "not started".
      const started = await w.mapped([3.792, 6.468], {
        name: 'Granted survey plan',
        stages: [
          { type: 'survey_plan', status: 'granted', statusOn: '2026-01-13' },
          'excision_gazette',
          'c_of_o',
        ],
      })
      await w.mapped([3.581, 6.469], { name: 'Nothing started' })
      await w.mapped([3.387, 6.556], { name: 'Titled', status: 'titled' })

      const map = await w.client.land.parcels.map({})
      const byName = Object.fromEntries(map.items.map((f) => [f.name, f]))
      expect(byName['Granted survey plan']).toMatchObject({
        id: started.id,
        inProgress: true,
        currentStage: { type: 'excision_gazette', status: 'not_started' },
      })
      expect(byName['Nothing started']?.inProgress).toBe(false)
      expect(byName.Titled?.inProgress).toBe(false)
      const chip = await w.client.land.parcels.list({ filter: 'in_progress' })
      expect(chip.items.map((p) => p.name)).toEqual(['Granted survey plan'])
    }))

  it('keeps to the viewport, while the extent and the missing count ignore it', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await golden(w, tx)
      const lekkiSide = await w.client.land.parcels.map({ bbox: [3.7, 6.4, 3.9, 6.5] })
      expect(lekkiSide.items.map((f) => f.name)).toEqual(['Plot 22, Folu Ayo'])
      expect(lekkiSide).toMatchObject({ total: 1, withoutBoundary: 1 })
      expect(lekkiSide.extent?.[0]).toBeCloseTo(3.387, 2)
      expect(await names(w.client, { bbox: [10, 10, 11, 11] })).toEqual([])
    }))

  it('applies the list’s filter, search and company rules, the switcher within the viewer’s companies', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await golden(w, tx)
      expect(await names(w.client, { filter: 'titled' })).toEqual(['Victoria Gardens tract'])
      expect(await names(w.client, { filter: 'blocked' })).toEqual(['Plot 22, Folu Ayo'])
      expect(await names(w.client, { q: 'parkview' })).toEqual(['Parkview Block B'])
      expect(await names(w.client, { q: 'P-0002' })).toEqual(['Victoria Gardens tract'])
      expect(await names(w.client, { entityId: w.parkview.id })).toEqual(['Parkview Block B'])
      const limited = await createMember(tx, w.org, { role: 'sales', entityIds: [w.parkview.id] })
      const theirs = w.as(limited.user)
      expect(await names(theirs, {})).toEqual(['Parkview Block B'])
      expect(await theirs.land.parcels.map({ entityId: w.lekki.id })).toMatchObject({
        items: [],
        total: 0,
        extent: null,
        withoutBoundary: 0,
      })
    }))

  it('pages by reference, with the total over the cap', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await golden(w, tx)
      const first = await w.client.land.parcels.map({ pageSize: 2 })
      expect(first).toMatchObject({ total: 3, pageSize: 2 })
      expect(first.items.map((f) => f.reference)).toEqual(['P-0001', 'P-0002'])
      const second = await w.client.land.parcels.map({ pageSize: 2, page: 2 })
      expect(second.items.map((f) => f.reference)).toEqual(['P-0003'])
      await expect(w.client.land.parcels.map({ pageSize: 201 })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
      })
    }))

  it('sends 100 parcels with 10-beacon rings in under 50 KB gzipped', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const ten = Array.from({ length: 10 }, (_, i): [string, string] => {
        const angle = (2 * Math.PI * i) / 10
        return [(150 * Math.cos(angle)).toFixed(2), (150 * Math.sin(angle)).toFixed(2)]
      })
      for (let i = 0; i < 100; i++) {
        const parcel = await createParcel(tx, w.org, {
          entityId: w.lekki.id,
          name: `Ibeju-Lekki layout plot ${i + 1}`,
        })
        const centre: [number, number] = [3.6 + (i % 10) * 0.01, 6.45 + Math.floor(i / 10) * 0.01]
        await createBoundary(tx, w.org, parcel, {
          system: w.system,
          beacons: beaconsAround(w.system.proj4, centre, ten),
        })
      }
      const map = await w.client.land.parcels.map({})
      expect(map.items).toHaveLength(100)
      const bytes = gzipSync(JSON.stringify(map)).byteLength
      expect(bytes).toBeLessThan(50 * 1024)
    }))
})
