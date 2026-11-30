import { z } from 'zod'
import { Decimal } from '../common/decimal'
import { nigerianState } from '../common/nigeria'
import { id } from '../common/schemas'
import {
  BEACON_LABEL_MAX,
  type Beacon,
  COORDINATE_LIMIT,
  closeRing,
  isCoordinate,
  MAX_BEACONS,
  ringProblems,
} from './boundary'
import { optionalText } from './fields'
import { MAX_SIZE_SQM, sizeSqmDecimal } from './size'

// Boundary inputs and outputs (slice 3 plan §4). The same rules drive the beacon grid, zod and
// the service (land/boundary.ts). Kept apart from schema.ts, which takes `boundaryInput` for
// Add parcel; the map list's shapes are in map-schema.ts.

const COORDINATE_FORMAT = /^\d{1,7}(\.\d{1,3})?$/

/** Metres with up to 3 decimals (mm), above zero and below 2,000,000. */
const coordinate = (word: 'easting' | 'northing', example: string) =>
  z
    .string()
    .trim()
    .regex(COORDINATE_FORMAT, {
      message: `Enter the ${word} in metres, like ${example}`,
      abort: true,
    })
    .refine(isCoordinate, {
      message: `Enter ${word === 'easting' ? 'an easting' : 'a northing'} between 0 and ${COORDINATE_LIMIT.toLocaleString('en-NG')} m`,
    })

export const beaconInput = z.strictObject({
  /** "SC/LA 4412"; shown "Beacon 3" when blank. */
  label: optionalText(BEACON_LABEL_MAX, 'the beacon'),
  easting: coordinate('easting', '541208.42'),
  northing: coordinate('northing', '712880.15'),
})
export type BeaconInput = z.input<typeof beaconInput>

const AREA_PATTERN = /^\d{1,10}(\.\d{1,4})?$/

export const SURVEY_PLAN_AREA_UNITS = ['ha', 'sqm'] as const

/** The area printed on the survey plan, in hectares or m². */
export const surveyPlanAreaInput = z
  .strictObject({
    value: z
      .string()
      .trim()
      .regex(AREA_PATTERN, { message: 'Enter an area like 4.2 or 42000', abort: true })
      .refine((v) => new Decimal(v).gt(0), { message: 'Enter an area above zero' }),
    unit: z.enum(SURVEY_PLAN_AREA_UNITS),
  })
  .superRefine((v, ctx) => {
    if (!AREA_PATTERN.test(v.value) || new Decimal(v.value).lte(0)) return
    const sqm = sizeSqmDecimal(v)
    if (sqm.gt(MAX_SIZE_SQM)) {
      ctx.addIssue({ code: 'custom', path: ['value'], message: 'Enter a smaller area' })
    } else if (sqm.toDecimalPlaces(2).lte(0)) {
      ctx.addIssue({
        code: 'custom',
        path: ['value'],
        message: 'Enter an area of at least 0.01 m²',
      })
    }
  })
export type SurveyPlanAreaInput = z.input<typeof surveyPlanAreaInput>

/** The survey plan's area as stored (numeric(14,2) m²). */
export function surveyPlanSqm(area: { value: string; unit: 'ha' | 'sqm' } | null): string | null {
  return area ? sizeSqmDecimal(area).toDecimalPlaces(2).toFixed(2) : null
}

/**
 * A boundary as the sheet sends it. The ring closes on its own (a closing repeat is dropped),
 * then the ring rules run with the grid row each problem belongs to.
 */
export const boundaryInput = z
  .strictObject({
    coordinateSystemId: id,
    beacons: z
      .array(beaconInput)
      // One more than the limit: a closing repeat of the first beacon is dropped below.
      .max(MAX_BEACONS + 1, { message: `Use up to ${MAX_BEACONS} beacons.` }),
    surveyPlanArea: surveyPlanAreaInput.nullish().transform((v) => v ?? null),
  })
  .transform((v) => ({ ...v, beacons: closeRing<Beacon>(v.beacons) }))
  .superRefine((v, ctx) => {
    for (const p of ringProblems(v.beacons)) {
      ctx.addIssue({ code: 'custom', path: p.path, message: p.message })
    }
  })
export type BoundaryInput = z.input<typeof boundaryInput>
export type BoundaryValues = z.output<typeof boundaryInput>

/** [lng, lat], WGS 84, 7 dp: for the map only. */
const lngLat = z.tuple([z.number(), z.number()])
export const bbox = z.tuple([z.number(), z.number(), z.number(), z.number()])

/**
 * Another non-archived parcel of the organization the boundary overlaps, in a company the viewer
 * can see. Parcels in other companies are never listed: only `hiddenOverlap` says one may exist.
 */
export const boundaryOverlap = z.object({
  parcelId: id,
  name: z.string(),
  reference: z.string(),
  /** m², 2 dp; null when it couldn't be worked out ("May overlap … Check both survey plans."). */
  overlapSqm: z.string().nullable(),
  /** Both in the same coordinate system: worked out exactly on the grid. */
  sameSystem: z.boolean(),
})
export type BoundaryOverlap = z.infer<typeof boundaryOverlap>

/** Every overlap warning a boundary has, as each read, check and save returns it. */
export const overlapFindings = {
  /** Largest first; at most 100 parcels are compared. */
  overlaps: z.array(boundaryOverlap),
  /** It may overlap a parcel in a company the viewer can't see (HIDDEN_OVERLAP_MESSAGE). */
  hiddenOverlap: z.boolean(),
  /** More than 100 parcels were near enough to compare; the rest weren't checked. */
  moreOverlaps: z.boolean(),
}
export const overlapResult = z.object(overlapFindings)
export type OverlapResult = z.infer<typeof overlapResult>

/** Warnings about where the beacons land (never a block). */
const placementWarnings = {
  /** In Nigeria but outside where this system is used. */
  outsideAreaOfUse: z.boolean(),
  /** Outside the parcel's state: probably swapped, or the wrong coordinate system. */
  outsideState: z.boolean(),
}

export const coordinateSystemSummary = z.object({
  id,
  code: z.string(),
  label: z.string(),
  epsg: z.number().int().nullable(),
  /** How closely the map can show it, in metres ("to within about 15 m"). */
  accuracyM: z.string(),
  transformation: z.string(),
})

export const beacon = z.object({
  label: z.string().nullable(),
  easting: z.string(),
  northing: z.string(),
})

export const areaComparison = z.object({
  against: z.enum(['survey_plan', 'size']),
  targetSqm: z.string(),
  differencePercent: z.string(),
  withinTolerance: z.boolean(),
})

export const parcelBoundary = z.object({
  parcelId: id,
  /** The parcel's boundary version (parcels.boundary_version): send it back to save or remove. */
  version: z.number().int().min(1),
  coordinateSystem: coordinateSystemSummary,
  /** As typed, in the coordinate system: the legal record. */
  beacons: z.array(beacon),
  /** Worked out on the grid, m² to 0.01. */
  areaSqm: z.string(),
  surveyPlanAreaSqm: z.string().nullable(),
  comparison: areaComparison,
  ring: z.array(lngLat),
  bbox,
  ...placementWarnings,
  /** Worked out when read: other parcels change. */
  ...overlapFindings,
  setAt: z.iso.datetime(),
  setBy: z.object({ name: z.string() }),
})
export type ParcelBoundary = z.infer<typeof parcelBoundary>

/** The parcel page's header fact and tab badge, without the overlap work. */
export const boundarySummary = z.object({
  areaSqm: z.string(),
  surveyPlanAreaSqm: z.string().nullable(),
  beaconCount: z.number().int().min(1),
  coordinateSystemLabel: z.string(),
  version: z.number().int().min(1),
})
export type BoundarySummary = z.infer<typeof boundarySummary>

/** What saving a boundary from Add parcel found. */
export const boundaryNotices = z.object({ ...overlapFindings, ...placementWarnings })

export const parcelIdInput = z.strictObject({ parcelId: id })

export const checkBoundaryInput = z.strictObject({
  /** Leaves the parcel itself out of the overlaps, and gives its state; absent while adding one. */
  parcelId: id.optional(),
  /** Add parcel's state, for the outside-the-state warning (a parcel's own state wins). */
  state: nigerianState.optional(),
  boundary: boundaryInput,
})
export type CheckBoundaryInput = z.input<typeof checkBoundaryInput>

export const checkBoundaryOutput = z.object({
  areaSqm: z.string(),
  ring: z.array(lngLat),
  bbox,
  ...placementWarnings,
  /** Swapping easting and northing would put it in the state and where this system is used. */
  swapSuggested: z.boolean(),
  ...overlapFindings,
})
export type CheckBoundaryOutput = z.infer<typeof checkBoundaryOutput>

export const setBoundaryInput = z.strictObject({
  parcelId: id,
  /**
   * The parcel's `boundaryVersion` as loaded (0: never had one). It moves on every set and
   * remove, so a save after someone else's remove and set is still stale.
   */
  expectedVersion: z.number().int().min(0),
  boundary: boundaryInput,
})
export type SetBoundaryInput = z.input<typeof setBoundaryInput>

export const removeBoundaryInput = z.strictObject({
  parcelId: id,
  expectedVersion: z.number().int().min(1),
})
export type RemoveBoundaryInput = z.input<typeof removeBoundaryInput>
