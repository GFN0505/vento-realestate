import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, parcelBoundaries, parcels } from '@/db/schema'
import { withRollback } from '@/test/db'
import {
  archiveEntityRow,
  createCoordinateSystem,
  createMember,
  createParcel,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { boundaryOf, PLOT22_CENTRE, plot22Beacons, squareBeacons } from './boundary.test-world'
import { addParcel, type LandWorld, landWorld } from './land.test-world'

async function world(tx: LandWorld['tx']) {
  const w = await landWorld(tx)
  const system = await createCoordinateSystem(tx)
  const plot = await createParcel(tx, w.org, { entityId: w.lekki.id, sizeSqm: '42000.00' })
  const plot22 = boundaryOf(system, plot22Beacons(system), { value: '4.2', unit: 'ha' })
  return { ...w, system, plot, plot22 }
}

const boundaryEvents = (tx: LandWorld['tx'], parcelId: string) =>
  tx
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.targetId, parcelId), eq(auditEvents.targetType, 'parcel')))

describe('land.boundaries.set', () => {
  it('stores the beacons as typed with everything derived, and audits the full after', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const saved = await w.client.land.boundaries.set({
        parcelId: w.plot.id,
        expectedVersion: 0,
        boundary: w.plot22,
      })
      expect(saved).toMatchObject({
        version: 1,
        areaSqm: '41790.07',
        surveyPlanAreaSqm: '42000.00',
        comparison: { against: 'survey_plan', differencePercent: '0.5', withinTolerance: true },
        coordinateSystem: { id: w.system.id, label: 'Minna / UTM zone 31N', accuracyM: '15.00' },
        outsideAreaOfUse: false,
        overlaps: [],
        setBy: { name: 'Ngozi Adeyemi' },
      })
      expect(saved.beacons.map((b) => b.label)).toEqual(w.plot22.beacons.map((b) => b.label))
      expect(saved.ring).toHaveLength(5)
      const [row] = await tx
        .select()
        .from(parcelBoundaries)
        .where(eq(parcelBoundaries.parcelId, w.plot.id))
      expect(row?.beacons[0]).toEqual({
        label: 'SC/LA 4410',
        e: w.plot22.beacons[0]?.easting,
        n: w.plot22.beacons[0]?.northing,
      })
      expect(Number(row?.centroidLng)).toBeCloseTo(PLOT22_CENTRE[0], 2)
      const [event] = await boundaryEvents(tx, w.plot.id)
      expect(event).toMatchObject({
        action: 'land.boundary.set',
        before: null,
        after: { coordinateSystem: 'Minna / UTM zone 31N', areaSqm: '41790.07' },
        metadata: {
          replaced: false,
          fromAdd: false,
          beaconCount: 5,
          entityId: w.lekki.id,
          version: 1,
          coordinateSystemId: w.system.id,
          coordinateSystemVersion: 1,
        },
      })
      expect(event?.after).toMatchObject({ beacons: expect.any(Array) })
      expect((event?.after as { beacons: unknown[] } | undefined)?.beacons).toHaveLength(5)
    }))

  it('replaces a boundary, keeping the one before in the audit trail', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const set = (expectedVersion: number, beacons = w.plot22) =>
        w.client.land.boundaries.set({ parcelId: w.plot.id, expectedVersion, boundary: beacons })
      await set(0)
      const square = boundaryOf(w.system, squareBeacons(w.system, PLOT22_CENTRE, 200))
      const replaced = await set(1, square)
      expect(replaced).toMatchObject({
        version: 2,
        areaSqm: '40000.00',
        surveyPlanAreaSqm: null,
        comparison: { against: 'size', targetSqm: '42000.00', differencePercent: '4.8' },
      })
      const events = await boundaryEvents(tx, w.plot.id)
      const second = events.find((e) => (e.metadata as { version?: number }).version === 2)
      expect(second).toMatchObject({
        before: { areaSqm: '41790.07', surveyPlanAreaSqm: '42000.00' },
        after: { areaSqm: '40000.00', surveyPlanAreaSqm: null },
        metadata: {
          replaced: true,
          beaconCount: 4,
          wasBeaconCount: 5,
          wasAreaSqm: '41790.07',
          wasCoordinateSystemId: w.system.id,
          wasCoordinateSystemVersion: 1,
        },
      })
      const activity = await w.client.land.parcels.activity({ id: w.plot.id })
      expect(activity.items.map((i) => i.what)).toEqual([
        'Boundary changed · 4 beacons · 4.00 ha (was 5 beacons, 4.18 ha)',
        'Boundary set · 5 beacons · 4.18 ha (Minna / UTM zone 31N)',
      ])
    }))

  it('answers stale, naming who set it, from an old version or when one appeared meanwhile', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const aisha = await createMember(tx, w.org, { role: 'admin', name: 'Aisha Bello' })
      await w.as(aisha.user).land.boundaries.set({
        parcelId: w.plot.id,
        expectedVersion: 0,
        boundary: w.plot22,
      })
      const stale = {
        code: 'CONFLICT',
        message:
          'Aisha Bello changed this boundary a moment ago. Check the latest, then save again.',
        data: { reason: 'stale', changedByName: 'Aisha Bello' },
      }
      for (const expectedVersion of [0, 2]) {
        await expect(
          w.client.land.boundaries.set({
            parcelId: w.plot.id,
            expectedVersion,
            boundary: w.plot22,
          }),
        ).rejects.toMatchObject(stale)
      }
      await expect(
        w.client.land.boundaries.remove({ parcelId: w.plot.id, expectedVersion: 3 }),
      ).rejects.toMatchObject(stale)
    }))

  it('stays stale after someone removes and sets it again (the version never restarts)', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const ngozi = w.client.land.boundaries
      await ngozi.set({ parcelId: w.plot.id, expectedVersion: 0, boundary: w.plot22 })
      // Loaded at version 1 here; meanwhile it's removed (2) and set again (3).
      await ngozi.remove({ parcelId: w.plot.id, expectedVersion: 1 })
      await ngozi.set({ parcelId: w.plot.id, expectedVersion: 2, boundary: w.plot22 })
      expect((await ngozi.get({ parcelId: w.plot.id }))?.version).toBe(3)
      expect((await w.client.land.parcels.get({ id: w.plot.id })).boundaryVersion).toBe(3)
      const stale = { code: 'CONFLICT', data: { reason: 'stale' } }
      await expect(
        ngozi.set({ parcelId: w.plot.id, expectedVersion: 1, boundary: w.plot22 }),
      ).rejects.toMatchObject(stale)
      await expect(ngozi.remove({ parcelId: w.plot.id, expectedVersion: 1 })).rejects.toMatchObject(
        stale,
      )
    }))

  it('moves a boundary to the newest version of its system, and refuses unknown or withdrawn ones', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const corrected = await createCoordinateSystem(tx, { code: w.system.code, version: 2 })
      const saved = await w.client.land.boundaries.set({
        parcelId: w.plot.id,
        expectedVersion: 0,
        boundary: w.plot22,
      })
      expect(saved.coordinateSystem.id).toBe(corrected.id)
      const withdrawn = await createCoordinateSystem(tx, {
        offered: false,
        label: 'Old Lagos grid',
      })
      const set = (coordinateSystemId: string) =>
        w.client.land.boundaries.set({
          parcelId: w.plot.id,
          expectedVersion: 1,
          boundary: { ...w.plot22, coordinateSystemId },
        })
      await expect(set(withdrawn.id)).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        message: 'Old Lagos grid is no longer offered. Choose another coordinate system.',
        data: { reason: 'coordinate_system_unknown' },
      })
      await expect(set(w.org.id)).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        message: 'Choose a coordinate system from the list.',
      })
    }))

  it('refuses an archived parcel and a parcel of an archived company', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const old = await createParcel(tx, w.org, { entityId: w.lekki.id, archived: true })
      await expect(
        w.client.land.boundaries.set({
          parcelId: old.id,
          expectedVersion: 0,
          boundary: w.plot22,
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'parcel_archived' } })
      await archiveEntityRow(tx, w.lekki)
      await expect(
        w.client.land.boundaries.set({
          parcelId: w.plot.id,
          expectedVersion: 0,
          boundary: w.plot22,
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'entity_archived' } })
      expect(
        await tx
          .select()
          .from(parcelBoundaries)
          .where(eq(parcelBoundaries.organizationId, w.org.id)),
      ).toEqual([])
    }))
})

describe('land.boundaries.remove and get', () => {
  it('removes the row, audits the full before and shows it in Activity', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await w.client.land.boundaries.set({
        parcelId: w.plot.id,
        expectedVersion: 0,
        boundary: w.plot22,
      })
      expect((await w.client.land.parcels.get({ id: w.plot.id })).boundary).toEqual({
        areaSqm: '41790.07',
        surveyPlanAreaSqm: '42000.00',
        beaconCount: 5,
        coordinateSystemLabel: 'Minna / UTM zone 31N',
        version: 1,
      })
      await w.client.land.boundaries.remove({ parcelId: w.plot.id, expectedVersion: 1 })
      expect(await w.client.land.boundaries.get({ parcelId: w.plot.id })).toBeNull()
      expect((await w.client.land.parcels.get({ id: w.plot.id })).boundary).toBeNull()
      const removed = (await boundaryEvents(tx, w.plot.id)).find(
        (e) => e.action === 'land.boundary.removed',
      )
      expect(removed).toMatchObject({ after: null, before: { areaSqm: '41790.07' } })
      expect((removed?.before as { beacons: unknown[] } | undefined)?.beacons).toHaveLength(5)
      const activity = await w.client.land.parcels.activity({ id: w.plot.id })
      expect(activity.items[0]?.what).toBe('Boundary removed')
    }))

  it('reads null for a parcel without one, and NOT_FOUND for one outside the viewer’s companies', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      expect(await w.client.land.boundaries.get({ parcelId: w.plot.id })).toBeNull()
      const parkviewOnly = await createMember(tx, w.org, {
        role: 'land_legal',
        entityIds: [w.parkview.id],
      })
      await expect(
        w.as(parkviewOnly.user).land.boundaries.get({ parcelId: w.plot.id }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))
})

describe('Add parcel with a boundary', () => {
  it('saves the parcel and its boundary in one go, with the checks’ notices', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const created = await w.client.land.parcels.create(
        addParcel(w.lekki.id, { name: 'Plot 23, Folu Ayo', boundary: w.plot22 }),
      )
      expect(created.boundary).toMatchObject({ beaconCount: 5, version: 1 })
      expect(created.notices).toEqual({
        boundary: {
          overlaps: [],
          hiddenOverlap: false,
          moreOverlaps: false,
          outsideAreaOfUse: false,
          outsideState: false,
        },
      })
      const [event] = (await boundaryEvents(tx, created.id)).filter(
        (e) => e.action === 'land.boundary.set',
      )
      expect(event?.metadata).toMatchObject({ fromAdd: true, replaced: false })
    }))

  it('saves nothing when the boundary is refused, not even the parcel', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const before = await tx.select().from(parcels).where(eq(parcels.organizationId, w.org.id))
      const wrongZone = await createCoordinateSystem(tx, { from: 'wgs84_utm_33n' })
      await expect(
        w.client.land.parcels.create(
          addParcel(w.lekki.id, {
            name: 'Plot 23, Folu Ayo',
            boundary: { ...w.plot22, coordinateSystemId: wrongZone.id },
          }),
        ),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'outside_nigeria' } })
      expect(await tx.select().from(parcels).where(eq(parcels.organizationId, w.org.id))).toEqual(
        before,
      )
    }))
})

describe('land.boundaries.check', () => {
  it('works out the area, map ring and overlaps without writing', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const checked = await w.client.land.boundaries.check({
        parcelId: w.plot.id,
        boundary: w.plot22,
      })
      expect(checked).toMatchObject({
        areaSqm: '41790.07',
        outsideAreaOfUse: false,
        outsideState: false,
        swapSuggested: false,
        overlaps: [],
        hiddenOverlap: false,
        moreOverlaps: false,
      })
      expect(checked.ring).toHaveLength(5)
      expect(
        await tx
          .select()
          .from(parcelBoundaries)
          .where(eq(parcelBoundaries.organizationId, w.org.id)),
      ).toEqual([])
    }))

  it('refuses people who can only view Land & title, so they can’t probe for parcels', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      for (const role of ['viewer', 'sales', 'finance'] as const) {
        const someone = await createMember(tx, w.org, { role })
        await expect(
          w.as(someone.user).land.boundaries.check({ boundary: w.plot22 }),
          role,
        ).rejects.toMatchObject({ code: 'FORBIDDEN', data: { reason: 'permission' } })
      }
    }))

  it('names overlaps only in the viewer’s companies; for others says only that one may exist', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const parkviewBlock = await createParcel(tx, w.org, {
        entityId: w.parkview.id,
        name: 'Parkview Block B',
      })
      const lekkiPlot = await createParcel(tx, w.org, { entityId: w.lekki.id, name: 'Lekki plot' })
      const at = (shift: [number, number]) => squareBeacons(w.system, PLOT22_CENTRE, 100, shift)
      const ngozi = w.client
      await ngozi.land.boundaries.set({
        parcelId: parkviewBlock.id,
        expectedVersion: 0,
        boundary: boundaryOf(w.system, at([0, 0])),
      })
      await ngozi.land.boundaries.set({
        parcelId: lekkiPlot.id,
        expectedVersion: 0,
        boundary: boundaryOf(w.system, at([200, 0])),
      })
      const probe = boundaryOf(w.system, squareBeacons(w.system, PLOT22_CENTRE, 300, [-50, -50]))
      const limited = await createMember(tx, w.org, {
        role: 'land_legal',
        entityIds: [w.parkview.id],
      })
      const seen = await w.as(limited.user).land.boundaries.check({ boundary: probe })
      expect(seen).toMatchObject({
        overlaps: [
          {
            parcelId: parkviewBlock.id,
            name: 'Parkview Block B',
            reference: 'P-0002',
            overlapSqm: '10000.00',
            sameSystem: true,
          },
        ],
        hiddenOverlap: true,
        moreOverlaps: false,
      })
      // Nothing about the hidden one: no id, name, reference, size or place.
      expect(JSON.stringify(seen.overlaps)).not.toContain(lekkiPlot.id)
      expect(JSON.stringify(seen)).not.toContain('5000')
      const everyone = await ngozi.land.boundaries.check({ boundary: probe })
      expect(everyone.hiddenOverlap).toBe(false)
      expect(everyone.overlaps.map((o) => o.name).sort()).toEqual([
        'Lekki plot',
        'Parkview Block B',
      ])
    }))

  it('refuses a boundary far bigger than a parcel, on check, set and Add parcel', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const tooWide = boundaryOf(w.system, [
        ...squareBeacons(w.system, PLOT22_CENTRE, 100).slice(0, 3),
        // A long thin sliver: tiny area, 10.01 km across.
        ...squareBeacons(w.system, PLOT22_CENTRE, 100, [-10_010, 0]).slice(0, 1),
      ])
      const tooBig = boundaryOf(w.system, squareBeacons(w.system, PLOT22_CENTRE, 3200))
      const refused = {
        code: 'BAD_REQUEST',
        message:
          'This boundary is much bigger than a parcel (over 10 km across or 1,000 ha). Check the coordinate system and the beacons.',
        data: { reason: 'boundary_too_large' },
      }
      for (const boundary of [tooWide, tooBig]) {
        await expect(w.client.land.boundaries.check({ boundary })).rejects.toMatchObject(refused)
        await expect(
          w.client.land.boundaries.set({ parcelId: w.plot.id, expectedVersion: 0, boundary }),
        ).rejects.toMatchObject(refused)
        await expect(
          w.client.land.parcels.create(addParcel(w.lekki.id, { name: 'Big plot', boundary })),
        ).rejects.toMatchObject(refused)
      }
      const justUnder = boundaryOf(w.system, squareBeacons(w.system, PLOT22_CENTRE, 3100))
      expect((await w.client.land.boundaries.check({ boundary: justUnder })).areaSqm).toBe(
        '9610000.00',
      )
    }))

  it('allows 60 checks a minute for one person, then asks them to wait', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { client } = clientAs(tx, w.ngozi.user, { storage: w.storage, rateLimit: true })
      const small = boundaryOf(w.system, squareBeacons(w.system, PLOT22_CENTRE, 20))
      for (let i = 0; i < 60; i++) await client.land.boundaries.check({ boundary: small })
      await expect(client.land.boundaries.check({ boundary: small })).rejects.toMatchObject({
        code: 'TOO_MANY_REQUESTS',
        message: "You've checked a lot of boundaries this minute. Try again shortly.",
      })
    }))

  it('warns when the beacons fall outside the parcel’s state, and suggests the swap that fixes it', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const swapped = boundaryOf(
        w.system,
        plot22Beacons(w.system).map((b) => ({ ...b, easting: b.northing, northing: b.easting })),
      )
      const warned = { outsideState: true, swapSuggested: true }
      expect(
        await w.client.land.boundaries.check({ parcelId: w.plot.id, boundary: swapped }),
      ).toMatchObject(warned)
      // Add parcel: no parcel yet, so the form sends its state.
      expect(
        await w.client.land.boundaries.check({ state: 'Lagos', boundary: swapped }),
      ).toMatchObject(warned)
      expect(await w.client.land.boundaries.check({ boundary: swapped })).toMatchObject({
        outsideState: false,
      })
      const saved = await w.client.land.boundaries.set({
        parcelId: w.plot.id,
        expectedVersion: 0,
        boundary: swapped,
      })
      expect(saved.outsideState).toBe(true)
      const created = await w.client.land.parcels.create(
        addParcel(w.lekki.id, { name: 'Plot 23, Folu Ayo', boundary: swapped }),
      )
      expect(created.notices?.boundary).toMatchObject({ outsideState: true })
      expect(
        await w.client.land.boundaries.check({ parcelId: w.plot.id, boundary: w.plot22 }),
      ).toMatchObject({ outsideState: false, swapSuggested: false })
    }))
})
