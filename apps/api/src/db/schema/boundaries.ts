import { sql } from 'drizzle-orm'
import {
  check,
  foreignKey,
  index,
  jsonb,
  numeric,
  pgTable,
  unique,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps } from '../columns'
import { users } from './auth'
import { coordinateSystems } from './coordinate-systems'
import { parcels } from './land'
import { organizations } from './organization'

// A parcel's boundary (land slice 3, decision 0028): one per parcel, in its own table so the
// list query and parcels.version never carry the jsonb. The beacons are the record, exactly as
// typed; area, WGS 84 ring, bbox and centroid are derived at save and never edited. Company
// scope comes through the parcel (no entity_id), as for stages and encumbrances. Replacing keeps
// the before in the audit trail; removing deletes the row with its full before there. Its
// version is parcels.boundary_version, which outlives a remove (review: a version on this row
// restarted at 1 after remove and set, so a stale save passed).

/** As stored: `e` and `n` are the easting and northing strings as typed (≤ 3 dp). */
export type StoredBeacon = { label: string | null; e: string; n: string }

export const parcelBoundaries = pgTable(
  'parcel_boundaries',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    parcelId: uuid().notNull(),
    /** The exact version that produced the ring: a correction never silently moves stored data. */
    coordinateSystemId: uuid()
      .notNull()
      .references(() => coordinateSystems.id, { onDelete: 'restrict' }),
    beacons: jsonb().$type<StoredBeacon[]>().notNull(),
    /** Shoelace on the grid coordinates, m². */
    areaSqm: numeric({ precision: 14, scale: 2 }).notNull(),
    surveyPlanAreaSqm: numeric({ precision: 14, scale: 2 }),
    /** [[lng, lat], …], 7 dp, the same length as beacons: for the map and the overlap prefilter. */
    ringWgs84: jsonb().$type<[number, number][]>().notNull(),
    minLng: numeric({ precision: 10, scale: 7 }).notNull(),
    minLat: numeric({ precision: 10, scale: 7 }).notNull(),
    maxLng: numeric({ precision: 10, scale: 7 }).notNull(),
    maxLat: numeric({ precision: 10, scale: 7 }).notNull(),
    centroidLng: numeric({ precision: 10, scale: 7 }).notNull(),
    centroidLat: numeric({ precision: 10, scale: 7 }).notNull(),
    setByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    unique('parcel_boundaries_org_id_unique').on(t.organizationId, t.id),
    unique('parcel_boundaries_org_parcel_unique').on(t.organizationId, t.parcelId),
    foreignKey({
      name: 'parcel_boundaries_parcel_fk',
      columns: [t.organizationId, t.parcelId],
      foreignColumns: [parcels.organizationId, parcels.id],
    }),
    // The overlap prefilter: an organization's boundaries whose latitudes meet the new one's.
    index('parcel_boundaries_org_lat_idx').on(t.organizationId, t.minLat, t.maxLat),
    index('parcel_boundaries_system_idx').on(t.coordinateSystemId),
    index('parcel_boundaries_set_by_idx').on(t.setByUserId),
    check(
      'parcel_boundaries_beacon_count',
      sql`jsonb_typeof(${t.beacons}) = 'array' and jsonb_array_length(${t.beacons}) between 3 and 200`,
    ),
    check(
      'parcel_boundaries_ring_length',
      sql`jsonb_typeof(${t.ringWgs84}) = 'array' and jsonb_array_length(${t.ringWgs84}) = jsonb_array_length(${t.beacons})`,
    ),
    check(
      'parcel_boundaries_bbox_ordered',
      sql`${t.minLng} <= ${t.maxLng} and ${t.minLat} <= ${t.maxLat}`,
    ),
    // The Nigeria box (NIGERIA_BOX in @vento/shared): outside it the system or the columns are wrong.
    check(
      'parcel_boundaries_in_nigeria',
      sql`${t.minLng} >= 2.5 and ${t.maxLng} <= 15 and ${t.minLat} >= 3.5 and ${t.maxLat} <= 14.5
        and ${t.centroidLng} between 2.5 and 15 and ${t.centroidLat} between 3.5 and 14.5`,
    ),
    check('parcel_boundaries_area_positive', sql`${t.areaSqm} > 0`),
    check(
      'parcel_boundaries_survey_plan_area_positive',
      sql`${t.surveyPlanAreaSqm} is null or ${t.surveyPlanAreaSqm} > 0`,
    ),
  ],
)
