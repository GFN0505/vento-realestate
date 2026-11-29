import { type Beacon, boundaryAreaSqm } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { parcels } from '@/db/schema'
import { withRollback } from '@/test/db'
import {
  createBoundary,
  createCoordinateSystem,
  createEntity,
  createOrganization,
  createParcel,
  type TestOrg,
} from '@/test/factories'
import { PLOT22_CENTRE, squareBeacons } from '../boundary.test-world'
import {
  clipper,
  findOverlaps,
  MAX_OVERLAP_CANDIDATES,
  type OverlapSubject,
  overlapMatters,
} from './overlaps'
import { beaconsAround, placeBeacons } from './reproject'

type System = Awaited<ReturnType<typeof createCoordinateSystem>>

function subject(system: System, beacons: Beacon[], parcelId?: string): OverlapSubject {
  const placed = placeBeacons(system, beacons)
  return {
    ...(parcelId && { parcelId }),
    systemCode: system.code,
    grid: beacons.map((b) => [Number(b.easting), Number(b.northing)]),
    ring: placed.ring,
    bbox: placed.bbox,
    areaSqm: boundaryAreaSqm(beacons),
  }
}

async function neighbour(
  tx: DbOrTx,
  org: TestOrg,
  system: System,
  beacons: Beacon[],
  options: { archived?: boolean; name?: string; entityId?: string } = {},
) {
  const parcel = await createParcel(tx, org, {
    name: options.name ?? 'Neighbour',
    ...(options.entityId && { entityId: options.entityId }),
  })
  await createBoundary(tx, org, parcel, { system, beacons })
  // Archived after its boundary: an archived parcel's boundary can't change (0026).
  if (options.archived) {
    await tx.update(parcels).set({ archivedAt: new Date() }).where(eq(parcels.id, parcel.id))
  }
  return parcel
}

const square = (system: System, side: number, shift: [number, number] = [0, 0]) =>
  squareBeacons(system, PLOT22_CENTRE, side, shift)

async function setup(tx: DbOrTx) {
  const org = await createOrganization(tx)
  const utm = await createCoordinateSystem(tx)
  const ctx = { organizationId: org.id, member: { entityIds: null } }
  /** The visible overlaps only; the flags are their own tests. */
  const overlaps = async (s: OverlapSubject) => (await findOverlaps(tx, ctx, s)).overlaps
  return { org, utm, overlaps, ctx }
}

describe('overlapMatters', () => {
  it('warns from 10 m² on one grid, and from 2% of the smaller parcel across systems', () => {
    expect(overlapMatters(9.99, true, ['10000.00', '10000.00'])).toBe(false)
    expect(overlapMatters(10, true, ['10000.00', '10000.00'])).toBe(true)
    expect(overlapMatters(199.99, false, ['10000.00', '50000.00'])).toBe(false)
    expect(overlapMatters(200, false, ['50000.00', '10000.00'])).toBe(true)
  })
})

describe('findOverlaps on the same grid', () => {
  it('finds nothing for a shared edge or a 9 m² sliver, and reports 0.12 ha', () =>
    withRollback(async (tx) => {
      const { org, utm, overlaps } = await setup(tx)
      const mine = subject(utm, square(utm, 100))
      await neighbour(tx, org, utm, square(utm, 100, [100, 0]), { name: 'Shares an edge' })
      await neighbour(tx, org, utm, square(utm, 3, [97, 97]), { name: 'Sliver' })
      expect(await overlaps(mine)).toEqual([])
      const big = await neighbour(tx, org, utm, square(utm, 100, [88, 0]), {
        name: 'Victoria Gardens tract',
      })
      expect(await overlaps(mine)).toEqual([
        {
          parcelId: big.id,
          name: 'Victoria Gardens tract',
          reference: 'P-0003',
          overlapSqm: '1200.00',
          sameSystem: true,
        },
      ])
    }))

  it('ignores archived parcels and the parcel itself', () =>
    withRollback(async (tx) => {
      const { org, utm, overlaps } = await setup(tx)
      await neighbour(tx, org, utm, square(utm, 100, [50, 0]), { archived: true })
      const itself = await neighbour(tx, org, utm, square(utm, 100))
      expect(await overlaps(subject(utm, square(utm, 100), itself.id))).toEqual([])
    }))

  it('never looks at another organization’s parcels', () =>
    withRollback(async (tx) => {
      const { utm, overlaps } = await setup(tx)
      const other = await createOrganization(tx)
      await neighbour(tx, other, utm, square(utm, 100))
      expect(await overlaps(subject(utm, square(utm, 100)))).toEqual([])
    }))
})

describe('findOverlaps across coordinate systems', () => {
  it('ignores an overlap under 2% of the smaller parcel and reports one above', () =>
    withRollback(async (tx) => {
      const { org, utm, overlaps } = await setup(tx)
      const belt = await createCoordinateSystem(tx, { from: 'minna_west_belt' })
      const mine = subject(utm, square(utm, 100))
      // About 1% (a metre-wide strip): within what the datum shift can make up.
      await neighbour(tx, org, belt, square(belt, 100, [99, 0]))
      expect(await overlaps(mine)).toEqual([])
      // About 10%.
      await neighbour(tx, org, belt, square(belt, 100, [90, 0]), { name: 'Parkview Block B' })
      const found = await overlaps(mine)
      expect(found).toMatchObject([{ name: 'Parkview Block B', sameSystem: false }])
      expect(Number(found[0]?.overlapSqm)).toBeGreaterThan(900)
      expect(Number(found[0]?.overlapSqm)).toBeLessThan(1100)
    }))
})

describe('findOverlaps for what the viewer can’t see, and at the limits', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('says only that a parcel in another company may overlap: no id, name or size', () =>
    withRollback(async (tx) => {
      const { org, utm } = await setup(tx)
      const theirs = await createEntity(tx, org, { name: 'Parkview Residences SPV Ltd' })
      const mine = await createEntity(tx, org, { name: 'Lekki Pearl Estates Ltd' })
      await neighbour(tx, org, utm, square(utm, 100, [50, 0]), { entityId: theirs.id })
      const limited = { organizationId: org.id, member: { entityIds: [mine.id] } }
      expect(await findOverlaps(tx, limited, subject(utm, square(utm, 100)))).toEqual({
        overlaps: [],
        hiddenOverlap: true,
        moreOverlaps: false,
      })
    }))

  it('falls back to “may overlap” when the clipper throws, without failing the read', () =>
    withRollback(async (tx) => {
      const { org, utm, overlaps } = await setup(tx)
      const other = await neighbour(tx, org, utm, square(utm, 100, [50, 0]))
      vi.spyOn(clipper, 'intersection').mockImplementation(() => {
        throw new Error('Unable to find segment')
      })
      expect(await overlaps(subject(utm, square(utm, 100)))).toEqual([
        {
          parcelId: other.id,
          name: 'Neighbour',
          reference: 'P-0001',
          overlapSqm: null,
          sameSystem: true,
        },
      ])
    }))

  it('compares at most 100 nearby parcels and says when there were more', () =>
    withRollback(async (tx) => {
      const { org, utm, ctx } = await setup(tx)
      // A long thin triangle; 101 small squares sit inside its bbox but above its long side.
      for (let i = 0; i <= MAX_OVERLAP_CANDIDATES; i++) {
        await neighbour(tx, org, utm, square(utm, 3, [600 + i * 4, 80]), { name: `Plot ${i}` })
      }
      const triangle = beaconsAround(utm.proj4, PLOT22_CENTRE, [
        ['0', '0'],
        ['1100', '0'],
        ['0', '100'],
      ])
      const strip = subject(utm, triangle)
      const result = await findOverlaps(tx, ctx, strip)
      expect(result).toMatchObject({ moreOverlaps: true, hiddenOverlap: false })
    }))
})
