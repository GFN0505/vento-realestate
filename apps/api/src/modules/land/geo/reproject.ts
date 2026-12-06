import {
  type Bbox,
  type Beacon,
  Decimal,
  NIGERIA_BOX,
  type NigerianState,
  paddedStateBox,
} from '@vento/shared'
import proj4, { type Converter } from 'proj4'
import { badRequest } from '@/lib/errors'

// Survey grid → WGS 84 for the map and the overlap prefilter only (decision 0028). The area never
// depends on this: it is worked out on the grid. Accuracy is the system's transformation's
// (about 15 m for Minna to WGS 84 (2)), which the page says.

export type LngLat = [number, number]

/** What reprojection needs of a coordinate system row. */
export type ProjectedSystem = {
  proj4: string
  label: string
  useMinLng: string
  useMinLat: string
  useMaxLng: string
  useMaxLat: string
}

export type Placement = {
  ring: LngLat[]
  bbox: Bbox
  centroid: LngLat
  /** In Nigeria, but outside where this system is used: an amber warning, never a block. */
  outsideAreaOfUse: boolean
  /** Outside the parcel's state (padded box): probably swapped or in the wrong system. A warning. */
  outsideState: boolean
  /** Swapping the columns would put it in the state and where this system is used. */
  swapSuggested: boolean
}

const WGS84 = '+proj=longlat +datum=WGS84 +no_defs'

// proj4 parses a definition each time it's given a string; a system's converter is reused.
const converters = new Map<string, Converter>()

function converterFor(definition: string): Converter {
  let converter = converters.get(definition)
  if (!converter) {
    converter = proj4(definition, WGS84)
    converters.set(definition, converter)
  }
  return converter
}

/** 7 dp (about 1 cm), as stored in numeric(10,7). */
export const round7 = (v: number): number => Math.round(v * 1e7) / 1e7

/** One grid point in WGS 84, [lng, lat], unrounded. */
export function gridToWgs84(definition: string, easting: number, northing: number): LngLat {
  const [lng, lat] = converterFor(definition).forward([easting, northing])
  return [lng ?? Number.NaN, lat ?? Number.NaN]
}

/** WGS 84 [lng, lat] onto the system's grid, [easting, northing] (the seed and tests use it). */
export function wgs84ToGrid(definition: string, lng: number, lat: number): [number, number] {
  const [e, n] = converterFor(definition).inverse([lng, lat])
  return [e ?? Number.NaN, n ?? Number.NaN]
}

/**
 * The area-weighted centroid on the grid, relative to the first beacon so the float products
 * stay small; reprojected, it's the map's dot for the parcel.
 */
function gridCentroid(points: readonly [number, number][]): [number, number] {
  const [x0, y0] = points[0] ?? [0, 0]
  let a = 0
  let cx = 0
  let cy = 0
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i] as [number, number]
    const [x2, y2] = points[(i + 1) % points.length] as [number, number]
    const ax = x1 - x0
    const ay = y1 - y0
    const bx = x2 - x0
    const by = y2 - y0
    const cross = ax * by - bx * ay
    a += cross
    cx += (ax + bx) * cross
    cy += (ay + by) * cross
  }
  return [x0 + cx / (3 * a), y0 + cy / (3 * a)]
}

const inBox = (
  [lng, lat]: LngLat,
  box: { minLng: number; minLat: number; maxLng: number; maxLat: number },
): boolean => lng >= box.minLng && lng <= box.maxLng && lat >= box.minLat && lat <= box.maxLat

const areaOfUseBox = (s: ProjectedSystem) => ({
  minLng: Number(s.useMinLng),
  minLat: Number(s.useMinLat),
  maxLng: Number(s.useMaxLng),
  maxLat: Number(s.useMaxLat),
})

function project(system: ProjectedSystem, points: readonly [number, number][]): LngLat[] {
  return points.map(([e, n]) => gridToWgs84(system.proj4, e, n))
}

const finite = (ring: readonly LngLat[]): boolean =>
  ring.every(([lng, lat]) => Number.isFinite(lng) && Number.isFinite(lat))

function bboxOf(ring: readonly LngLat[]): Bbox {
  const lngs = ring.map((p) => p[0])
  const lats = ring.map((p) => p[1])
  return [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)]
}

/**
 * Where the beacons are on the map. Every beacon must fall in the broad Nigeria box: otherwise
 * BAD_REQUEST `outside_nigeria`, with `swapSuggested` when swapping easting and northing would
 * put them inside. Outside the system's own area of use, or outside the parcel's state, is only
 * a warning. The state check is what catches a swap inside Nigeria: in Lagos, Minna / UTM 31N
 * and West Belt beacons swapped still land in Nigeria and in the zone, but in the sea or Ondo.
 */
export function placeBeacons(
  system: ProjectedSystem,
  beacons: readonly Beacon[],
  state?: NigerianState,
): Placement {
  const grid = beacons.map((b): [number, number] => [Number(b.easting), Number(b.northing)])
  const swapped = grid.map(([e, n]): [number, number] => [n, e])
  const ring = project(system, grid)
  const inNigeria = (r: readonly LngLat[]) => finite(r) && r.every((p) => inBox(p, NIGERIA_BOX))
  const area = areaOfUseBox(system)
  const stateBox = state ? paddedStateBox(state) : null
  /** Where a right placement lands: in Nigeria, the system's area and the state. */
  const fits = (r: readonly LngLat[]) =>
    inNigeria(r) &&
    r.every((p) => inBox(p, area)) &&
    (!stateBox || r.every((p) => inBox(p, stateBox)))
  if (!inNigeria(ring)) {
    const swappedRing = project(system, swapped)
    throw badRequest(
      'outside_nigeria',
      `These beacons aren't in Nigeria in ${system.label}. Check the coordinate system, or whether easting and northing are swapped.`,
      { swapSuggested: stateBox ? fits(swappedRing) : inNigeria(swappedRing) },
    )
  }
  const outsideAreaOfUse = !ring.every((p) => inBox(p, area))
  const outsideState = stateBox !== null && !ring.every((p) => inBox(p, stateBox))
  const swapSuggested = (outsideAreaOfUse || outsideState) && fits(project(system, swapped))
  const [cx, cy] = gridCentroid(grid)
  const [clng, clat] = gridToWgs84(system.proj4, cx, cy)
  const rounded = ring.map(([lng, lat]): LngLat => [round7(lng), round7(lat)])
  return {
    ring: rounded,
    bbox: bboxOf(rounded),
    centroid: [round7(clng), round7(clat)],
    outsideAreaOfUse,
    outsideState,
    swapSuggested,
  }
}

/** Whether a stored ring lies outside the parcel's state (reads re-derive it). */
export function outsideStateOf(ring: readonly LngLat[], state: NigerianState): boolean {
  const box = paddedStateBox(state)
  return !ring.every((p) => inBox(p, box))
}

/**
 * Beacons around a centre: the centre ([lng, lat], WGS 84) onto the system's grid to the
 * centimetre, then each offset in metres added exactly. The area is the offsets' own, whatever
 * the centre. The golden-thread seed and the tests make fictional survey plans this way.
 */
export function beaconsAround(
  definition: string,
  centre: LngLat,
  offsets: readonly [string, string][],
  labels: readonly (string | null)[] = [],
): Beacon[] {
  const [e, n] = wgs84ToGrid(definition, centre[0], centre[1])
  const e0 = new Decimal(e).toDecimalPlaces(2)
  const n0 = new Decimal(n).toDecimalPlaces(2)
  return offsets.map(([de, dn], i) => ({
    label: labels[i] ?? null,
    easting: e0.plus(de).toFixed(2),
    northing: n0.plus(dn).toFixed(2),
  }))
}
