import { Decimal } from '../common/decimal'
import { hectares } from './size'

// A parcel's boundary (slice 3, decision 0028): the survey plan's beacons, as typed, in one
// coordinate system. The ring rules, area and comparison live here so the form, zod and the API
// agree, and the form checks everything on the device (offline too). Decimal and integer
// millimetres only: coordinates near 2,000,000 m with 3 decimals are beyond what a float sums
// exactly.

export const MIN_BEACONS = 3
/** Far above any survey plan seen, and it keeps requests small (owner, question 10). */
export const MAX_BEACONS = 200
export const BEACON_LABEL_MAX = 30
/** Eastings and northings are metres below this, with up to 3 decimals (mm). */
export const COORDINATE_LIMIT = 2_000_000

/** "Should match the survey plan within 1%" (ParcelEditor board); a product setting, not law. */
export const AREA_TOLERANCE_PERCENT = '1'
/** An overlap with a parcel in the same coordinate system worth a warning (owner, question 4). */
export const OVERLAP_SAME_SYSTEM_SQM = 10
/**
 * Across coordinate systems, the share of the smaller parcel worth a warning: the datum shift
 * (about 15 m) makes smaller overlaps noise.
 */
export const OVERLAP_CROSS_SYSTEM_PERCENT = 2

/** 10 km² (1,000 ha), and 10 km across on the grid: far larger than any parcel. */
export const MAX_BOUNDARY_SQM = 10_000_000
export const MAX_BOUNDARY_SPAN_M = 10_000

export const BOUNDARY_TOO_LARGE_MESSAGE =
  'This boundary is much bigger than a parcel (over 10 km across or 1,000 ha). Check the coordinate system and the beacons.'

/** For a parcel the viewer can't see: one line, no name, place or size (security review). */
export const HIDDEN_OVERLAP_MESSAGE =
  "May overlap a parcel in a company you can't see. Ask an owner to check it."

/** A broad box around Nigeria: a beacon outside it is in the wrong system or swapped. */
export const NIGERIA_BOX = { minLng: 2.5, minLat: 3.5, maxLng: 15, maxLat: 14.5 } as const

export type Beacon = { label: string | null; easting: string; northing: string }

/** [west, south, east, north] in degrees. */
export type Bbox = [number, number, number, number]

/** "SC/LA 4412", or "Beacon 3" when it has no label. */
export function beaconName(beacon: Pick<Beacon, 'label'>, index: number): string {
  return beacon.label ?? `Beacon ${index + 1}`
}

const COORDINATE_PATTERN = /^\d{1,7}(\.\d{1,3})?$/

/** A plain decimal with up to 3 places, above zero and below the limit. */
export function isCoordinate(value: string): boolean {
  if (!COORDINATE_PATTERN.test(value)) return false
  const d = new Decimal(value)
  return d.gt(0) && d.lt(COORDINATE_LIMIT)
}

/** Millimetres as an integer, so orientation tests are exact. */
function mm(value: string): bigint {
  const [whole = '0', fraction = ''] = value.split('.')
  return BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, '0').slice(0, 3))
}

type Point = { x: bigint; y: bigint }

const pointOf = (b: Beacon): Point => ({ x: mm(b.easting), y: mm(b.northing) })
const samePoint = (a: Point, b: Point): boolean => a.x === b.x && a.y === b.y

/**
 * The ring closes on its own: a last beacon at the first beacon's coordinates is dropped, not
 * refused. A last beacon with the first's label but elsewhere stays, and the duplicate-label rule
 * names it (it's a typing mistake, not a closing repeat).
 */
export function closeRing<T extends Beacon>(beacons: readonly T[]): T[] {
  const list = [...beacons]
  const first = list[0]
  const last = list[list.length - 1]
  if (list.length < 2 || !first || !last) return list
  const coordinates = [first.easting, first.northing, last.easting, last.northing]
  if (coordinates.every(isCoordinate) && samePoint(pointOf(first), pointOf(last))) list.pop()
  return list
}

export type RingProblem = { path: (string | number)[]; message: string }

/** -1, 0 or 1: which side of a→b the point c is on. */
function orientation(a: Point, b: Point, c: Point): number {
  const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
  return cross === 0n ? 0 : cross > 0n ? 1 : -1
}

const between = (p: bigint, q: bigint, r: bigint): boolean =>
  (p <= r ? p : r) <= q && q <= (p >= r ? p : r)

/** c on the segment a–b, given the three are collinear. */
const onSegment = (a: Point, b: Point, c: Point): boolean =>
  between(a.x, c.x, b.x) && between(a.y, c.y, b.y)

/** Whether segments p1–p2 and q1–q2 meet anywhere, touching included. */
function segmentsMeet(p1: Point, p2: Point, q1: Point, q2: Point): boolean {
  const o1 = orientation(p1, p2, q1)
  const o2 = orientation(p1, p2, q2)
  const o3 = orientation(q1, q2, p1)
  const o4 = orientation(q1, q2, p2)
  if (o1 !== o2 && o3 !== o4) return true
  return (
    (o1 === 0 && onSegment(p1, p2, q1)) ||
    (o2 === 0 && onSegment(p1, p2, q2)) ||
    (o3 === 0 && onSegment(q1, q2, p1)) ||
    (o4 === 0 && onSegment(q1, q2, p2))
  )
}

/** Side i runs from beacon i to the next; adjacent sides doubling back on each other is a spike. */
function doublesBack(a: Point, b: Point, c: Point): boolean {
  if (orientation(a, b, c) !== 0) return false
  return (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y) < 0n
}

const sideName = (beacons: readonly Beacon[], i: number): string =>
  `${beaconName(beacons[i] as Beacon, i)}–${beaconName(beacons[(i + 1) % beacons.length] as Beacon, (i + 1) % beacons.length)}`

/** The first pair of sides that cross or touch (O(n²), n ≤ 200), or null for a simple ring. */
function firstCrossing(beacons: readonly Beacon[]): [number, number] | null {
  const pts = beacons.map(pointOf)
  const n = pts.length
  const at = (i: number) => pts[i % n] as Point
  for (let i = 0; i < n; i++) {
    if (doublesBack(at(i), at(i + 1), at(i + 2))) return [i, (i + 1) % n]
    for (let j = i + 2; j < n; j++) {
      // The last side meets the first at beacon 1 by design.
      if (i === 0 && j === n - 1) continue
      if (segmentsMeet(at(i), at(i + 1), at(j), at(j + 1))) return [i, j]
    }
  }
  return null
}

/**
 * Everything wrong with a closed ring, with the grid row each problem belongs to. Rows whose
 * coordinates aren't numbers yet are the fields' own errors; the ring checks wait for them.
 */
export function ringProblems(beacons: readonly Beacon[]): RingProblem[] {
  if (beacons.length < MIN_BEACONS) {
    return [{ path: ['beacons'], message: `Add at least ${MIN_BEACONS} beacons.` }]
  }
  if (beacons.length > MAX_BEACONS) {
    return [{ path: ['beacons'], message: `Use up to ${MAX_BEACONS} beacons.` }]
  }
  const problems: RingProblem[] = []
  const seen = new Map<string, number>()
  beacons.forEach((b, i) => {
    if (b.label === null) return
    const key = b.label.toLowerCase()
    if (seen.has(key)) {
      problems.push({ path: ['beacons', i, 'label'], message: `${b.label} is listed twice.` })
    } else seen.set(key, i)
  })
  if (!beacons.every((b) => isCoordinate(b.easting) && isCoordinate(b.northing))) return problems
  const pts = beacons.map(pointOf)
  for (let i = 1; i < pts.length; i++) {
    if (samePoint(pts[i] as Point, pts[i - 1] as Point)) {
      problems.push({
        path: ['beacons', i],
        message: `${beaconName(beacons[i] as Beacon, i)} is at the same point as ${beaconName(beacons[i - 1] as Beacon, i - 1)}.`,
      })
    }
  }
  if (problems.length > 0) return problems
  const crossing = firstCrossing(beacons)
  if (crossing) {
    const [a, b] = crossing
    return [
      {
        path: ['beacons', b],
        message: `The boundary crosses itself between ${sideName(beacons, a)} and ${sideName(beacons, b)}. Check the order of the beacons.`,
      },
    ]
  }
  // Stored to 0.01 m²: anything that rounds to nothing would fail the database's check.
  if (boundaryAreaSqm(beacons) === '0.00') {
    return [
      {
        path: ['beacons'],
        message: "These beacons don't enclose any land. Check the coordinates.",
      },
    ]
  }
  return []
}

/** Twice the signed area, relative to the first beacon so the products stay small. */
function shoelace(beacons: readonly Beacon[]): Decimal {
  const first = beacons[0]
  if (!first) return new Decimal(0)
  const x0 = new Decimal(first.easting)
  const y0 = new Decimal(first.northing)
  const rel = beacons.map((b) => [
    new Decimal(b.easting).minus(x0),
    new Decimal(b.northing).minus(y0),
  ])
  let sum = new Decimal(0)
  for (let i = 0; i < rel.length; i++) {
    const [x1, y1] = rel[i] as [Decimal, Decimal]
    const [x2, y2] = rel[(i + 1) % rel.length] as [Decimal, Decimal]
    sum = sum.plus(x1.times(y2).minus(x2.times(y1)))
  }
  return sum
}

/**
 * The area on the survey grid (shoelace on the coordinates as typed), in m² to 0.01, which is
 * how Nigerian survey plans state it. Either winding gives the same area.
 */
export function boundaryAreaSqm(beacons: readonly Beacon[]): string {
  return shoelace(beacons).abs().dividedBy(2).toDecimalPlaces(2).toFixed(2)
}

/** Each side's length in metres to 1 dp, from beacon i to the next (the last back to the first). */
export function sideLengths(beacons: readonly Beacon[]): string[] {
  return beacons.map((b, i) => {
    const next = beacons[(i + 1) % beacons.length] as Beacon
    const dx = new Decimal(next.easting).minus(b.easting)
    const dy = new Decimal(next.northing).minus(b.northing)
    return dx.pow(2).plus(dy.pow(2)).sqrt().toDecimalPlaces(1).toFixed(1)
  })
}

export type AreaComparison = {
  /** The survey plan's area when typed; otherwise the parcel's Size (owner, question 5). */
  against: 'survey_plan' | 'size'
  targetSqm: string
  /** |worked out − target| ÷ target × 100, to 1 dp. */
  differencePercent: string
  /** Decided on the exact difference: 1.00% is within, 1.01% isn't (it reads "1.0%"). */
  withinTolerance: boolean
}

/** How the worked-out area compares with the survey plan's, or with Size when there's none. */
export function compareArea(
  areaSqm: string,
  target: { surveyPlanAreaSqm: string | null; sizeSqm: string },
): AreaComparison {
  const against = target.surveyPlanAreaSqm ? 'survey_plan' : 'size'
  const targetSqm = target.surveyPlanAreaSqm ?? target.sizeSqm
  const difference = new Decimal(areaSqm).minus(targetSqm).abs().dividedBy(targetSqm).times(100)
  return {
    against,
    targetSqm,
    differencePercent: difference.toDecimalPlaces(1).toFixed(1),
    withinTolerance: difference.lte(AREA_TOLERANCE_PERCENT),
  }
}

/** "4.18 ha" for a worked-out area. */
export function areaHectaresText(sqm: string): string {
  return `${hectares(sqm)} ha`
}

/**
 * Larger than any parcel: more than 10 km² or 10 km across on the grid. Refused on the server
 * (check, set, Add parcel), so beacons can't be used to sweep the map for other parcels.
 */
export function boundaryTooLarge(beacons: readonly Beacon[]): boolean {
  if (beacons.length === 0) return false
  const eastings = beacons.map((b) => new Decimal(b.easting))
  const northings = beacons.map((b) => new Decimal(b.northing))
  const span = (values: Decimal[]) => Decimal.max(...values).minus(Decimal.min(...values))
  return (
    span(eastings).gt(MAX_BOUNDARY_SPAN_M) ||
    span(northings).gt(MAX_BOUNDARY_SPAN_M) ||
    new Decimal(boundaryAreaSqm(beacons)).gt(MAX_BOUNDARY_SQM)
  )
}
