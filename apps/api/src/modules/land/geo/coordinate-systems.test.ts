import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { coordinateSystems } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createCoordinateSystem, createCoordinateSystemDefault } from '@/test/factories'
import { daysFromToday } from '../boundary.test-world'
import { mapSetup } from '../parcels-map.service'
import { defaultsOn, offeredSystems, systemForNewBoundary } from './coordinate-systems'

describe('offeredSystems', () => {
  it('offers only offered systems, the newest offered version of each code', () =>
    withRollback(async (tx) => {
      const minna = await createCoordinateSystem(tx)
      const corrected = await createCoordinateSystem(tx, { code: minna.code, version: 2 })
      const draft = await createCoordinateSystem(tx, {
        code: minna.code,
        version: 3,
        offered: false,
      })
      const hidden = await createCoordinateSystem(tx, { from: 'minna_west_belt', offered: false })
      const ids = (await offeredSystems(tx)).map((s) => s.id)
      expect(ids).toContain(corrected.id)
      expect(ids).not.toContain(minna.id)
      expect(ids).not.toContain(draft.id)
      expect(ids).not.toContain(hidden.id)
    }))
})

describe('verified systems in production', () => {
  it('lists and accepts only systems a surveyor has confirmed when verification is required', () =>
    withRollback(async (tx) => {
      const draft = await createCoordinateSystem(tx)
      const confirmed = await createCoordinateSystem(tx, { from: 'minna_west_belt' })
      await tx
        .update(coordinateSystems)
        .set({ verifiedBy: 'Surveyor reference G1-01', verifiedAt: '2026-12-01' })
        .where(eq(coordinateSystems.id, confirmed.id))
      const production = { requireVerified: true }
      const ids = (await offeredSystems(tx, production)).map((s) => s.id)
      expect(ids).toContain(confirmed.id)
      expect(ids).not.toContain(draft.id)
      expect((await systemForNewBoundary(tx, confirmed.id, production)).id).toBe(confirmed.id)
      await expect(systemForNewBoundary(tx, draft.id, production)).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'coordinate_system_unknown' },
      })
      // Outside production (this run) the draft is usable.
      expect((await systemForNewBoundary(tx, draft.id)).id).toBe(draft.id)
    }))
})

describe('defaultsOn', () => {
  it('gives each state the default effective on the day, and none to a state without one', () =>
    withRollback(async (tx) => {
      const utm31 = await createCoordinateSystem(tx)
      const belt = await createCoordinateSystem(tx, { from: 'minna_west_belt' })
      const [lastYear, today, nextMonth] = [
        daysFromToday(-365),
        daysFromToday(0),
        daysFromToday(30),
      ]
      await createCoordinateSystemDefault(tx, {
        state: 'Lagos',
        code: utm31.code,
        effectiveFrom: lastYear,
      })
      await createCoordinateSystemDefault(tx, {
        state: 'Lagos',
        code: belt.code,
        effectiveFrom: nextMonth,
      })
      const offered = await offeredSystems(tx)
      expect((await defaultsOn(tx, today, offered)).Lagos).toBe(utm31.id)
      expect((await defaultsOn(tx, nextMonth, offered)).Lagos).toBe(belt.id)
      expect((await defaultsOn(tx, daysFromToday(-366), offered)).Lagos).toBeUndefined()
      expect((await defaultsOn(tx, today, offered)).Kano).toBeUndefined()
    }))

  it('gives no default when the state’s system is no longer offered', () =>
    withRollback(async (tx) => {
      const gone = await createCoordinateSystem(tx, { offered: false })
      await createCoordinateSystemDefault(tx, {
        state: 'Lagos',
        code: gone.code,
        effectiveFrom: daysFromToday(-365),
      })
      expect(
        (await defaultsOn(tx, daysFromToday(0), await offeredSystems(tx))).Lagos,
      ).toBeUndefined()
    }))
})

describe('mapSetup', () => {
  it('returns the tiles it is given, the picker’s systems and today’s defaults', () =>
    withRollback(async (tx) => {
      const utm31 = await createCoordinateSystem(tx)
      await createCoordinateSystemDefault(tx, {
        state: 'Lagos',
        code: utm31.code,
        effectiveFrom: daysFromToday(-365),
      })
      const tiles = {
        light: 'https://tiles.example/{z}/{x}/{y}.png',
        dark: 'https://tiles.example/dark/{z}/{x}/{y}.png',
        attribution: '© OpenStreetMap',
        maxZoom: 20,
      }
      const setup = await mapSetup({ db: tx }, tiles, daysFromToday(0))
      expect(setup.tiles).toEqual(tiles)
      expect(setup.defaults.Lagos).toBe(utm31.id)
      expect(setup.coordinateSystems.find((s) => s.id === utm31.id)).toEqual({
        id: utm31.id,
        code: utm31.code,
        label: 'Minna / UTM zone 31N',
        epsg: 26331,
        note: 'As on most Lagos survey plans',
        accuracyM: '15.00',
      })
      expect((await mapSetup({ db: tx }, null)).tiles).toBeNull()
    }))
})
