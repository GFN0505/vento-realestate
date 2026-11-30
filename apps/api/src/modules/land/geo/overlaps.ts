import {
  type Bbox,
  type BoundaryOverlap,
  Decimal,
  OVERLAP_CROSS_SYSTEM_PERCENT,
  OVERLAP_SAME_SYSTEM_SQM,
  type OverlapResult,
  parcelReference,
} from '@vento/shared'
import { and, asc, eq, gte, isNull, lte, ne } from 'drizzle-orm'
import * as polyclip from 'polyclip-ts'
import type { MemberContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { coordinateSystems, parcelBoundaries, parcels, type StoredBeacon } from '@/db/schema'
import { logger } from '@/lib/logger'
import type { LngLat } from './reproject'

// The overlap warning (plan §2, owner questions 3 and 4): against the same organization's
// non-archived parcels with a boundary, never another organization's. A bbox intersection in
// SQL finds the candidates (parcel_boundaries_org_lat_idx, at most 100), then each pair is
// clipped in a common plane: the grid when both use the same coordinate system (exact, so
// beacons shared by adjacent parcels give 0 m²), otherwise both WGS 84 rings in a local plane
// around the pair. Never stored (other parcels change) and never a block.
//
// Parcels in companies the viewer can't see are never listed, sized or placed: only one
// `hiddenOverlap` flag says one may exist (security review: per-parcel results made `check` a
// way to locate hidden parcels).

type Pair = [number, number]
type Ring = Pair[]
type MultiPolygon = Ring[][]

/**
 * The clipper, behind one object so a test can make it throw. polyclip-ts (a maintained
 * TypeScript port of polygon-clipping, exact predicates) can still throw on degenerate input.
 */
export const clipper = {
  intersection: (a: Ring[], b: Ring[]): MultiPolygon => polyclip.intersection(a, b),
}

/** The boundary being checked, as it would be saved. */
export type OverlapSubject = {
  /** Left out of the candidates; absent while adding a parcel. */
  parcelId?: string
  /** Same code = the same survey grid (a new version corrects our parameters, not the plan's grid). */
  systemCode: string
  grid: readonly [number, number][]
  ring: readonly LngLat[]
  bbox: Bbox
  areaSqm: string
}

type Candidate = {
  parcelId: string
  name: string
  referenceNumber: number
  entityId: string
  beacons: StoredBeacon[]
  ring: [number, number][]
  areaSqm: string
  code: string
}

/** Compared per check; a boundary near more than this many parcels says so (`moreOverlaps`). */
export const MAX_OVERLAP_CANDIDATES = 100

/** Mean Earth radius (IUGG), for the local plane across systems. */
const EARTH_RADIUS_M = 6_371_008.8

async function candidatesFor(
  db: DbOrTx,
  organizationId: string,
  subject: OverlapSubject,
): Promise<Candidate[]> {
  const [west, south, east, north] = subject.bbox
  return db
    .select({
      parcelId: parcelBoundaries.parcelId,
      name: parcels.name,
      referenceNumber: parcels.referenceNumber,
      entityId: parcels.entityId,
      beacons: parcelBoundaries.beacons,
      ring: parcelBoundaries.ringWgs84,
      areaSqm: parcelBoundaries.areaSqm,
      code: coordinateSystems.code,
    })
    .from(parcelBoundaries)
    .innerJoin(
      parcels,
      and(
        eq(parcels.organizationId, parcelBoundaries.organizationId),
        eq(parcels.id, parcelBoundaries.parcelId),
      ),
    )
    .innerJoin(coordinateSystems, eq(coordinateSystems.id, parcelBoundaries.coordinateSystemId))
    .where(
      and(
        eq(parcelBoundaries.organizationId, organizationId),
        isNull(parcels.archivedAt),
        subject.parcelId ? ne(parcelBoundaries.parcelId, subject.parcelId) : undefined,
        lte(parcelBoundaries.minLat, String(north)),
        gte(parcelBoundaries.maxLat, String(south)),
        lte(parcelBoundaries.minLng, String(east)),
        gte(parcelBoundaries.maxLng, String(west)),
      ),
    )
    .orderBy(asc(parcels.referenceNumber))
    .limit(MAX_OVERLAP_CANDIDATES + 1)
}

/** Shoelace in floats: an overlap is a warning's size, not a record. */
function ringArea(ring: readonly Pair[]): number {
  let sum = 0
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i] as Pair
    const [x2, y2] = ring[(i + 1) % ring.length] as Pair
    sum += x1 * y2 - x2 * y1
  }
  return Math.abs(sum) / 2
}

function multiPolygonArea(shape: MultiPolygon): number {
  let total = 0
  for (const [outer, ...holes] of shape) {
    if (!outer) continue
    total += ringArea(outer) - holes.reduce((n, h) => n + ringArea(h), 0)
  }
  return total
}

const closed = (points: readonly Pair[]): Ring => {
  const first = points[0]
  return first ? [...points, first] : []
}

/** Both grids moved to a local origin, so the floats keep their millimetres. */
function sameSystemOverlap(subject: OverlapSubject, other: Candidate): number {
  const [x0, y0] = subject.grid[0] ?? [0, 0]
  const local = (e: number, n: number): Pair => [e - x0, n - y0]
  const a = closed(subject.grid.map(([e, n]) => local(e, n)))
  const b = closed(other.beacons.map((p) => local(Number(p.e), Number(p.n))))
  return multiPolygonArea(clipper.intersection([a], [b]))
}

/** An equirectangular plane around the pair: its error is far below the datum's 15 m. */
function crossSystemOverlap(subject: OverlapSubject, other: Candidate): number {
  const all = [...subject.ring, ...other.ring]
  const lng0 = all.reduce((n, p) => n + p[0], 0) / all.length
  const lat0 = all.reduce((n, p) => n + p[1], 0) / all.length
  const k = (Math.PI / 180) * EARTH_RADIUS_M
  const cos = Math.cos((lat0 * Math.PI) / 180)
  const local = ([lng, lat]: readonly [number, number]): Pair => [
    (lng - lng0) * k * cos,
    (lat - lat0) * k,
  ]
  const a = closed(subject.ring.map(local))
  const b = closed(other.ring.map(local))
  return multiPolygonArea(clipper.intersection([a], [b]))
}

/** Worth a warning: 10 m² on one grid, or 2% of the smaller parcel across systems. */
export function overlapMatters(
  overlapSqm: number,
  sameSystem: boolean,
  areas: [string, string],
): boolean {
  if (sameSystem) return overlapSqm >= OVERLAP_SAME_SYSTEM_SQM
  const smaller = Decimal.min(areas[0], areas[1])
  return new Decimal(overlapSqm).gte(smaller.times(OVERLAP_CROSS_SYSTEM_PERCENT).dividedBy(100))
}

/**
 * The overlap in m², or null when the clipper fails on this pair: the bboxes already meet, so the
 * warning becomes "May overlap … Check both survey plans." rather than breaking a read or a save
 * that has already committed. Only the two parcel ids are logged.
 */
function measure(subject: OverlapSubject, other: Candidate, sameSystem: boolean): number | null {
  try {
    const sqm = sameSystem ? sameSystemOverlap(subject, other) : crossSystemOverlap(subject, other)
    return Number.isFinite(sqm) ? sqm : null
  } catch {
    logger.warn('boundary_overlap_unmeasured', {
      parcelId: subject.parcelId ?? null,
      otherParcelId: other.parcelId,
    })
    return null
  }
}

/** The overlaps this boundary has: visible ones largest first, hidden ones as one flag. */
export async function findOverlaps(
  db: DbOrTx,
  ctx: { organizationId: string; member: Pick<MemberContext, 'entityIds'> },
  subject: OverlapSubject,
): Promise<OverlapResult> {
  const found = await candidatesFor(db, ctx.organizationId, subject)
  const candidates = found.slice(0, MAX_OVERLAP_CANDIDATES)
  const limits = ctx.member.entityIds
  const visible: { overlap: BoundaryOverlap; sqm: number }[] = []
  let hiddenOverlap = false
  for (const other of candidates) {
    const sameSystem = other.code === subject.systemCode
    const sqm = measure(subject, other, sameSystem)
    if (sqm !== null && !overlapMatters(sqm, sameSystem, [subject.areaSqm, other.areaSqm])) continue
    if (limits !== null && !limits.includes(other.entityId)) {
      hiddenOverlap = true
      continue
    }
    visible.push({
      // Unmeasured ones first: they need both survey plans looked at.
      sqm: sqm ?? Number.POSITIVE_INFINITY,
      overlap: {
        parcelId: other.parcelId,
        name: other.name,
        reference: parcelReference(other.referenceNumber),
        overlapSqm: sqm === null ? null : new Decimal(sqm).toDecimalPlaces(2).toFixed(2),
        sameSystem,
      },
    })
  }
  return {
    overlaps: visible.sort((a, b) => b.sqm - a.sqm).map((v) => v.overlap),
    hiddenOverlap,
    moreOverlaps: found.length > MAX_OVERLAP_CANDIDATES,
  }
}
