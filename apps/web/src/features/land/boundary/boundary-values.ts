import {
  type AreaComparison,
  type Beacon,
  type BoundaryInput,
  beaconInput,
  beaconName,
  boundaryAreaSqm,
  closeRing,
  compareArea,
  Decimal,
  isCoordinate,
  type ParcelBoundary,
  ringProblems,
  sideLengths,
  surveyPlanAreaInput,
  surveyPlanSqm,
} from '@vento/shared'

/*
 * What the beacon grid holds while someone types or pastes (slice 3 plan §8): strings for every
 * cell, so nothing typed is ever lost, and blank rows are simply ignored. The shared ring rules
 * and field schemas check it on the device (offline too); the request it becomes is checked
 * again by zod and the server.
 */

export type DraftBeacon = { key: string; label: string; easting: string; northing: string }

export type PlanAreaUnit = 'ha' | 'sqm'

export type BoundaryDraft = {
  coordinateSystemId: string
  /** Chosen by hand: a change of state no longer moves it to the state's default. */
  systemPicked: boolean
  beacons: DraftBeacon[]
  planArea: { value: string; unit: PlanAreaUnit }
}

/** A new boundary starts with room for the fewest beacons a ring can have. */
const STARTING_ROWS = 3

let nextKey = 0
const key = () => `beacon-${++nextKey}`

export const blankBeacon = (): DraftBeacon => ({ key: key(), label: '', easting: '', northing: '' })

const fromBeacon = (b: Beacon): DraftBeacon => ({
  key: key(),
  label: b.label ?? '',
  easting: b.easting,
  northing: b.northing,
})

export function newDraft(coordinateSystemId: string): BoundaryDraft {
  return {
    coordinateSystemId,
    systemPicked: false,
    beacons: Array.from({ length: STARTING_ROWS }, blankBeacon),
    planArea: { value: '', unit: 'ha' },
  }
}

/** "42000.00" m² → 4.2 ha; an area that needs more than 4 decimals in hectares stays in m². */
function planAreaOf(sqm: string | null): BoundaryDraft['planArea'] {
  if (!sqm) return { value: '', unit: 'ha' }
  const ha = new Decimal(sqm).dividedBy(10_000)
  if (ha.decimalPlaces() <= 4) return { value: ha.toString(), unit: 'ha' }
  return { value: new Decimal(sqm).toString(), unit: 'sqm' }
}

/** Edit boundary: the beacons exactly as typed, in the system they were typed in. */
export function draftFrom(boundary: ParcelBoundary): BoundaryDraft {
  return {
    coordinateSystemId: boundary.coordinateSystem.id,
    systemPicked: true,
    beacons: boundary.beacons.map(fromBeacon),
    planArea: planAreaOf(boundary.surveyPlanAreaSqm),
  }
}

/** "541,208.42 " → "541208.42": separators and spaces out, as the paste does. */
export const plainNumber = (text: string): string => text.replace(/[\s  ,]/g, '')

const isBlankRow = (b: DraftBeacon) => !b.label.trim() && !b.easting.trim() && !b.northing.trim()

/** The rows with anything in them, in order: these are the beacons. */
export const filledBeacons = (draft: BoundaryDraft): DraftBeacon[] =>
  draft.beacons.filter((b) => !isBlankRow(b))

export const hasBeacons = (draft: BoundaryDraft): boolean => filledBeacons(draft).length > 0

const asBeacon = (b: DraftBeacon): Beacon => ({
  label: b.label.trim() || null,
  easting: plainNumber(b.easting),
  northing: plainNumber(b.northing),
})

/** The request's boundary. A blank Area on survey plan is none. */
export function toBoundaryInput(draft: BoundaryDraft): BoundaryInput {
  const area = draft.planArea.value.trim()
  return {
    coordinateSystemId: draft.coordinateSystemId,
    beacons: filledBeacons(draft).map((b) => {
      const { label, easting, northing } = asBeacon(b)
      return { ...(label && { label }), easting, northing }
    }),
    surveyPlanArea: area ? { value: plainNumber(area), unit: draft.planArea.unit } : null,
  }
}

/**
 * Where each problem shows: a cell (`<row key>.easting`), a row (`<row key>`), the whole grid
 * (`beacons`), the coordinate system (`system`) or Area on survey plan (`planArea`).
 */
export type DraftProblems = Partial<Record<string, string>>

const firstIssue = (result: { success: boolean; error?: { issues: { message: string }[] } }) =>
  result.success ? undefined : result.error?.issues[0]?.message

/** One cell's problem, with the shared field's own words ("Enter the easting in metres, …"). */
export function cellProblem(
  field: 'label' | 'easting' | 'northing',
  value: string,
): string | undefined {
  const schema = beaconInput.shape[field]
  return firstIssue(schema.safeParse(field === 'label' ? value : plainNumber(value)))
}

/**
 * Everything wrong with the draft, placed where it shows. The ring rules (fewest beacons, a label
 * twice, the same point twice, the boundary crossing itself, no land enclosed) name the grid row
 * they belong to; they wait for every coordinate to be a number.
 */
export function draftProblems(draft: BoundaryDraft): DraftProblems {
  const problems: DraftProblems = {}
  if (!draft.coordinateSystemId) problems.system = 'Choose the coordinate system on the survey plan'
  const rows = filledBeacons(draft)
  for (const row of rows) {
    for (const field of ['label', 'easting', 'northing'] as const) {
      const problem = cellProblem(field, row[field])
      if (problem) problems[`${row.key}.${field}`] = problem
    }
  }
  const closed = closeRing(rows.map((row) => ({ ...asBeacon(row), row })))
  for (const p of ringProblems(closed)) {
    const index = typeof p.path[1] === 'number' ? p.path[1] : null
    const row = index === null ? undefined : closed[index]?.row
    const place = !row ? 'beacons' : p.path[2] === 'label' ? `${row.key}.label` : row.key
    problems[place] ??= p.message
  }
  const area = planAreaProblem(draft)
  if (area) problems.planArea = area
  return problems
}

/** Area on survey plan, when typed and not an area (blank is fine: it's optional). */
function planAreaProblem(draft: BoundaryDraft): string | undefined {
  const area = draft.planArea.value.trim()
  if (!area) return undefined
  return firstIssue(
    surveyPlanAreaInput.safeParse({ value: plainNumber(area), unit: draft.planArea.unit }),
  )
}

/** The first problem's place in grid order (for focus): system, then rows, then the area. */
export function firstProblemPlace(draft: BoundaryDraft, problems: DraftProblems): string | null {
  const order = [
    'system',
    ...draft.beacons.flatMap((b) => [
      `${b.key}.label`,
      `${b.key}.easting`,
      `${b.key}.northing`,
      b.key,
    ]),
    'beacons',
    'planArea',
  ]
  return order.find((place) => problems[place]) ?? null
}

/** The beacons as the ring rules see them, once every cell is a number and the ring is sound. */
export function soundRing(draft: BoundaryDraft): Beacon[] | null {
  const rows = filledBeacons(draft)
  if (
    rows.some(
      (r) => !isCoordinate(plainNumber(r.easting)) || !isCoordinate(plainNumber(r.northing)),
    )
  ) {
    return null
  }
  const ring = closeRing(rows.map(asBeacon))
  return ringProblems(ring).length === 0 ? ring : null
}

/** The side from one beacon to another in metres to 1 dp; null until both have numbers. */
function sideBetween(a: DraftBeacon, b: DraftBeacon): string | null {
  const pair = [asBeacon(a), asBeacon(b)]
  if (!pair.every((x) => isCoordinate(x.easting) && isCoordinate(x.northing))) return null
  return sideLengths(pair)[0] ?? null
}

/**
 * Each row's side, the one that ends at its beacon (from the one before), in metres to 1 dp; the
 * first row has none (the closing side has its own line, `closingSide`).
 */
export function sidesByRow(draft: BoundaryDraft): Record<string, string | null> {
  const rows = filledBeacons(draft)
  const sides: Record<string, string | null> = {}
  rows.forEach((row, i) => {
    const before = rows[i - 1]
    sides[row.key] = before ? sideBetween(before, row) : null
  })
  return sides
}

/** The side that closes the ring, from the last beacon back to the first, once there are 3. */
export function closingSide(
  draft: BoundaryDraft,
): { from: string; to: string; metres: string } | null {
  const rows = filledBeacons(draft)
  const first = rows[0]
  const last = rows[rows.length - 1]
  if (rows.length < 3 || !first || !last) return null
  const metres = sideBetween(last, first)
  if (!metres) return null
  return {
    from: beaconName(asBeacon(last), rows.length - 1),
    to: beaconName(asBeacon(first), 0),
    metres,
  }
}

export type LocalResult = {
  beacons: Beacon[]
  areaSqm: string
  /** Against the survey plan's area when typed, else the parcel's Size; null with neither. */
  comparison: AreaComparison | null
}

/** The area and how it compares, worked out on the device; null until the ring is sound. */
export function localResult(draft: BoundaryDraft, sizeSqm: string | null): LocalResult | null {
  const beacons = soundRing(draft)
  if (!beacons) return null
  const areaSqm = boundaryAreaSqm(beacons)
  const area = draft.planArea.value.trim()
  const plan =
    area && !planAreaProblem(draft)
      ? surveyPlanSqm({ value: plainNumber(area), unit: draft.planArea.unit })
      : null
  const size = sizeSqm && new Decimal(sizeSqm).gt(0) ? sizeSqm : null
  const comparison =
    plan || size ? compareArea(areaSqm, { surveyPlanAreaSqm: plan, sizeSqm: size ?? '0' }) : null
  return { beacons, areaSqm, comparison }
}

/** Swap easting and northing on every beacon (the commonest mistake, plan §2). */
export function swapped(draft: BoundaryDraft): BoundaryDraft {
  return {
    ...draft,
    beacons: draft.beacons.map((b) => ({ ...b, easting: b.northing, northing: b.easting })),
  }
}

/** The grid after a paste: the pasted beacons replace every row. */
export function withPasted(draft: BoundaryDraft, beacons: readonly Beacon[]): BoundaryDraft {
  return { ...draft, beacons: beacons.map(fromBeacon) }
}
