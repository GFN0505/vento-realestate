import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  date,
  index,
  integer,
  numeric,
  pgTable,
  text,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core'
import { id, timestamps } from '../columns'

// Coordinate systems for survey beacons (land slice 3, decision 0028). Platform configuration
// (decision 0015): no organization_id, read-only to customers, changed by reviewed data-only
// migrations. A system's parameters never change in place (0026 guards); a correction is a new
// version, and a boundary points at the exact version that produced its WGS 84 ring.

export const coordinateSystems = pgTable(
  'coordinate_systems',
  {
    id: id(),
    /** "minna_utm_31n"; versions of one code are corrections of the same system. */
    code: text().notNull(),
    version: integer().notNull(),
    /** "Minna / UTM zone 31N". */
    label: text().notNull(),
    /** The projected CRS's EPSG code (26331); null for one EPSG doesn't list. */
    epsg: integer(),
    /** The full definition, including the chosen +towgs84 (the transformation is data, not EPSG's default). */
    proj4: text().notNull(),
    /** "Minna to WGS 84 (2), EPSG:1168". */
    transformation: text().notNull(),
    /** How closely the WGS 84 ring can be trusted, in metres. */
    accuracyM: numeric({ precision: 6, scale: 2 }).notNull(),
    useMinLng: numeric({ precision: 10, scale: 7 }).notNull(),
    useMinLat: numeric({ precision: 10, scale: 7 }).notNull(),
    useMaxLng: numeric({ precision: 10, scale: 7 }).notNull(),
    useMaxLat: numeric({ precision: 10, scale: 7 }).notNull(),
    /** Under the picker: "As on most Lagos survey plans". */
    note: text(),
    /** Where the parameters came from. */
    source: text().notNull(),
    /**
     * Who or what the parameters were checked against: "Public sources (EPSG), owner's decision
     * 30 Nov 2026; not surveyor-reviewed" for 0027, or a reference to a surveyor's engagement for a
     * later review, never their name and SURCON number unless they consented in writing (the repo
     * is public). Recorded once; null while a draft.
     */
    verifiedBy: text(),
    verifiedAt: date({ mode: 'string' }),
    /** Shown in the picker; new boundaries use the newest offered version of a code. */
    offered: boolean().notNull().default(false),
    ...timestamps,
  },
  (t) => [
    unique('coordinate_systems_code_version_unique').on(t.code, t.version),
    check('coordinate_systems_code_shape', sql`${t.code} ~ '^[a-z0-9_]+$'`),
    check('coordinate_systems_version_positive', sql`${t.version} >= 1`),
    check('coordinate_systems_label_length', sql`char_length(${t.label}) between 2 and 80`),
    check('coordinate_systems_accuracy', sql`${t.accuracyM} >= 0`),
    check(
      'coordinate_systems_area_of_use',
      sql`${t.useMinLng} < ${t.useMaxLng} and ${t.useMinLat} < ${t.useMaxLat}`,
    ),
    check(
      'coordinate_systems_verified_consistent',
      sql`(${t.verifiedBy} is null) = (${t.verifiedAt} is null)`,
    ),
  ],
)

/** The system a state's survey plans usually use, with effective dates; one open row per state. */
export const coordinateSystemDefaults = pgTable(
  'coordinate_system_defaults',
  {
    id: id(),
    /** A NIGERIAN_STATES value, checked by zod where it's written. */
    state: text().notNull(),
    /** A coordinate_systems code (the trigger in 0026 checks it exists); its newest offered version. */
    coordinateSystemCode: text().notNull(),
    effectiveFrom: date({ mode: 'string' }).notNull(),
    effectiveTo: date({ mode: 'string' }),
    source: text().notNull(),
    verifiedAt: date({ mode: 'string' }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('coordinate_system_defaults_open_unique')
      .on(t.state)
      .where(sql`${t.effectiveTo} is null`),
    index('coordinate_system_defaults_state_idx').on(t.state, t.effectiveFrom),
    check(
      'coordinate_system_defaults_dates',
      sql`${t.effectiveTo} is null or ${t.effectiveTo} > ${t.effectiveFrom}`,
    ),
  ],
)
