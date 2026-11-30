import {
  type Bbox,
  type Beacon,
  type BoundarySummary,
  compareArea,
  type NigerianState,
  type OverlapResult,
  type ParcelBoundary,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { coordinateSystems, parcelBoundaries, parcels, type StoredBeacon, users } from '@/db/schema'
import { actorFor, actorStandingOf } from '@/modules/audit/audit-read.service'
import { type LngLat, outsideStateOf } from './geo/reproject'

/** A boundary joined to its parcel, whose boundary_version is the boundary's version. */
const parcelJoin = and(
  eq(parcels.organizationId, parcelBoundaries.organizationId),
  eq(parcels.id, parcelBoundaries.parcelId),
)

// How a boundary reads (slice 3 plan §4): the full boundary for its tab and sheet, and the
// summary the parcel page's header and tab badge use (one cheap join, no overlap work).

export const toStoredBeacons = (beacons: readonly Beacon[]): StoredBeacon[] =>
  beacons.map((b) => ({ label: b.label, e: b.easting, n: b.northing }))

export const fromStoredBeacons = (beacons: readonly StoredBeacon[]): Beacon[] =>
  beacons.map((b) => ({ label: b.label, easting: b.e, northing: b.n }))

/** A boundary row with its coordinate system and who set it, as reads need it. */
export type BoundaryRecord = {
  id: string
  parcelId: string
  version: number
  beacons: StoredBeacon[]
  areaSqm: string
  surveyPlanAreaSqm: string | null
  ring: [number, number][]
  bbox: Bbox
  setAt: Date
  setByName: string
  system: {
    id: string
    code: string
    version: number
    label: string
    epsg: number | null
    accuracyM: string
    transformation: string
    proj4: string
    useMinLng: string
    useMinLat: string
    useMaxLng: string
    useMaxLat: string
  }
}

/**
 * The parcel's boundary, or null. The caller has already loaded the parcel in scope; `lock`
 * takes the row `for update` (after the parcel's lock, as every land write orders them).
 */
export async function loadBoundary(
  db: DbOrTx,
  organizationId: string,
  parcelId: string,
  options: { lock?: boolean } = {},
): Promise<BoundaryRecord | null> {
  const query = db
    .select({
      id: parcelBoundaries.id,
      parcelId: parcelBoundaries.parcelId,
      version: parcels.boundaryVersion,
      beacons: parcelBoundaries.beacons,
      areaSqm: parcelBoundaries.areaSqm,
      surveyPlanAreaSqm: parcelBoundaries.surveyPlanAreaSqm,
      ring: parcelBoundaries.ringWgs84,
      minLng: parcelBoundaries.minLng,
      minLat: parcelBoundaries.minLat,
      maxLng: parcelBoundaries.maxLng,
      maxLat: parcelBoundaries.maxLat,
      setAt: parcelBoundaries.updatedAt,
      setByUserId: parcelBoundaries.setByUserId,
      setByName: users.name,
      setByStanding: actorStandingOf(parcelBoundaries.setByUserId, parcelBoundaries.organizationId),
      system: {
        id: coordinateSystems.id,
        code: coordinateSystems.code,
        version: coordinateSystems.version,
        label: coordinateSystems.label,
        epsg: coordinateSystems.epsg,
        accuracyM: coordinateSystems.accuracyM,
        transformation: coordinateSystems.transformation,
        proj4: coordinateSystems.proj4,
        useMinLng: coordinateSystems.useMinLng,
        useMinLat: coordinateSystems.useMinLat,
        useMaxLng: coordinateSystems.useMaxLng,
        useMaxLat: coordinateSystems.useMaxLat,
      },
    })
    .from(parcelBoundaries)
    .innerJoin(parcels, parcelJoin)
    .innerJoin(coordinateSystems, eq(coordinateSystems.id, parcelBoundaries.coordinateSystemId))
    .innerJoin(users, eq(users.id, parcelBoundaries.setByUserId))
    .where(
      and(
        eq(parcelBoundaries.organizationId, organizationId),
        eq(parcelBoundaries.parcelId, parcelId),
      ),
    )
  const [row] = await (options.lock ? query.for('update', { of: parcelBoundaries }) : query)
  if (!row) return null
  const { minLng, minLat, maxLng, maxLat, setByUserId, setByName, setByStanding, ...rest } = row
  return {
    ...rest,
    bbox: [Number(minLng), Number(minLat), Number(maxLng), Number(maxLat)],
    // Named as the audit log names people: someone outside the organization isn't.
    setByName: actorFor({
      actorUserId: setByUserId,
      actorName: setByName,
      actorStanding: setByStanding,
    }).name,
  }
}

/** Whether the ring lies outside the system's own area of use (reads re-derive it). */
export function outsideUse(ring: readonly LngLat[], system: BoundaryRecord['system']): boolean {
  const [w, s, e, n] = [system.useMinLng, system.useMinLat, system.useMaxLng, system.useMaxLat].map(
    Number,
  ) as [number, number, number, number]
  return !ring.every(([lng, lat]) => lng >= w && lng <= e && lat >= s && lat <= n)
}

export function toParcelBoundary(
  b: BoundaryRecord,
  parcel: { sizeSqm: string; state: string },
  overlaps: OverlapResult,
): ParcelBoundary {
  return {
    parcelId: b.parcelId,
    version: b.version,
    coordinateSystem: {
      id: b.system.id,
      code: b.system.code,
      label: b.system.label,
      epsg: b.system.epsg,
      accuracyM: b.system.accuracyM,
      transformation: b.system.transformation,
    },
    beacons: fromStoredBeacons(b.beacons),
    areaSqm: b.areaSqm,
    surveyPlanAreaSqm: b.surveyPlanAreaSqm,
    comparison: compareArea(b.areaSqm, {
      surveyPlanAreaSqm: b.surveyPlanAreaSqm,
      sizeSqm: parcel.sizeSqm,
    }),
    ring: b.ring,
    bbox: b.bbox,
    outsideAreaOfUse: outsideUse(b.ring, b.system),
    outsideState: outsideStateOf(b.ring, parcel.state as NigerianState),
    ...overlaps,
    setAt: b.setAt.toISOString(),
    setBy: { name: b.setByName },
  }
}

/** The parcel page's boundary facts: one indexed join on the 1:1 key. */
export async function boundarySummaryOf(
  db: DbOrTx,
  organizationId: string,
  parcelId: string,
): Promise<BoundarySummary | null> {
  const [row] = await db
    .select({
      areaSqm: parcelBoundaries.areaSqm,
      surveyPlanAreaSqm: parcelBoundaries.surveyPlanAreaSqm,
      beaconCount: sql<number>`jsonb_array_length(${parcelBoundaries.beacons})::int`,
      coordinateSystemLabel: coordinateSystems.label,
      version: parcels.boundaryVersion,
    })
    .from(parcelBoundaries)
    .innerJoin(parcels, parcelJoin)
    .innerJoin(coordinateSystems, eq(coordinateSystems.id, parcelBoundaries.coordinateSystemId))
    .where(
      and(
        eq(parcelBoundaries.organizationId, organizationId),
        eq(parcelBoundaries.parcelId, parcelId),
      ),
    )
  return row ?? null
}
