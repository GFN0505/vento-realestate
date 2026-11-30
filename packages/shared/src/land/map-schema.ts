import { z } from 'zod'
import { nigerianState } from '../common/nigeria'
import { id, MAX_PAGE, paginated } from '../common/schemas'
import { bbox } from './boundary-schema'
import { PARCEL_FILTERS, parcelStatus, titleStageStatus, titleStageType } from './schema'

// The map (slice 3 plan §4): what the picker and tiles need, and the parcels list's Map view as
// a bounded, paginated list. A map feature carries no cost, seller, beacons or claimant.

export const mapSetupInput = z.strictObject({})

export const mapTiles = z.object({
  /** Raster tile URL templates ({z}/{x}/{y}), from server configuration (decision 0029). */
  light: z.string(),
  dark: z.string(),
  attribution: z.string(),
  maxZoom: z.number().int().min(1).max(22),
})
export type MapTiles = z.infer<typeof mapTiles>

export const coordinateSystemOption = z.object({
  id,
  code: z.string(),
  label: z.string(),
  epsg: z.number().int().nullable(),
  /** "As on most Lagos survey plans". */
  note: z.string().nullable(),
  accuracyM: z.string(),
})
export type CoordinateSystemOption = z.infer<typeof coordinateSystemOption>

export const mapSetup = z.object({
  /** null: no tiles configured; the map still draws boundaries on a plain grid. */
  tiles: mapTiles.nullable(),
  /** Offered systems, the newest version of each. */
  coordinateSystems: z.array(coordinateSystemOption),
  /** The default system per state, effective today (Lagos). */
  defaults: z.partialRecord(nigerianState, id),
})
export type MapSetup = z.infer<typeof mapSetup>

/** A map page holds up to 200 parcels; the web asks for the viewport and says when there are more. */
export const MAP_PAGE_SIZE = 200

export const parcelsMapInput = z.strictObject({
  page: z.coerce.number().int().min(1).max(MAX_PAGE).default(1),
  pageSize: z.coerce.number().int().min(1).max(MAP_PAGE_SIZE).default(MAP_PAGE_SIZE),
  /** As the list: name, area, LGA or reference. */
  q: z.string().trim().max(100).optional(),
  filter: z.enum(PARCEL_FILTERS).default('all'),
  /** The company switcher, intersected with the viewer's companies. */
  entityId: id.optional(),
  /** The viewport [west, south, east, north]; absent = everything the filter matches. */
  bbox: bbox.refine(([w, s, e, n]) => w <= e && s <= n, { message: 'Invalid map area' }).optional(),
})
export type ParcelsMapInput = z.input<typeof parcelsMapInput>

export const parcelMapFeature = z.object({
  id,
  reference: z.string(),
  name: z.string(),
  area: z.string().nullable(),
  lga: z.string(),
  sizeSqm: z.string(),
  status: parcelStatus,
  /** The list's *In progress* chip: not titled, and any title stage under way (granted counts). */
  inProgress: z.boolean(),
  currentStage: z.object({ type: titleStageType, status: titleStageStatus }).nullable(),
  encumbrance: z.object({
    /** An active encumbrance blocks sales (decision 0027). */
    blocked: z.boolean(),
    /** Any active encumbrance, blocking or not. */
    encumbered: z.boolean(),
  }),
  centroid: z.tuple([z.number(), z.number()]),
  ring: z.array(z.tuple([z.number(), z.number()])),
})
export type ParcelMapFeature = z.infer<typeof parcelMapFeature>

export const parcelsMapOutput = paginated(parcelMapFeature).extend({
  /** Every boundary the filter matches (the viewport ignored), to fit the map; null when none. */
  extent: bbox.nullable(),
  /** Parcels the filter matches that have no boundary yet ("4 of 6 parcels have a boundary"). */
  withoutBoundary: z.number().int().min(0),
})
export type ParcelsMapOutput = z.infer<typeof parcelsMapOutput>
