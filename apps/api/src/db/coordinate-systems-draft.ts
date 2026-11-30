import type { NigerianState } from '@vento/shared'
import { and, eq, isNull, sql } from 'drizzle-orm'
import type { DbOrTx } from './client'
import { coordinateSystemDefaults, coordinateSystems } from './schema'

// DEV AND TEST ONLY. The draft short list from the slice 3 plan §2, until a licensed surveyor
// confirms it (gate G1). The app never imports this: production rows come from the reviewed
// data migration 0027, which is written after G1 with `verified_by` filled in. The local seed
// and the test factory use these drafts meanwhile, and say so.
//
// Parameters: epsg.io, checked 29 Nov 2026 (26331, 26332, 26391, 26392, 26393, 32631–32633),
// with Minna to WGS 84 (2), EPSG:1168 (about 15 m, Nigeria onshore and offshore) as the proposed
// transformation, as the plan drafts it. Areas of use: EPSG's own for 26331/26332 are offshore,
// so these are drafted as the zone's or belt's width within the broad Nigeria box (UTM zones 31,
// 32 and 33 span 0–6°, 6–12° and 12–18° E; the belts split Nigeria at 6°30′ and 10°30′ E). The
// surveyor confirms all of it.

export const DRAFT_NOTICE = 'Coordinate systems are a draft until a surveyor confirms them.'

const CLARKE_1880_RGS = '+a=6378249.145 +rf=293.465'
const MINNA_TO_WGS84 = '+towgs84=-92,-93,122,0,0,0,0'
const MINNA_TRANSFORMATION = 'Minna to WGS 84 (2), EPSG:1168'
const SOURCE = 'epsg.io, checked 29 Nov 2026 (draft: not yet confirmed by a surveyor, gate G1)'

export type DraftSystem = {
  code: string
  label: string
  epsg: number
  proj4: string
  transformation: string
  accuracyM: string
  use: { minLng: string; minLat: string; maxLng: string; maxLat: string }
  note: string | null
}

const minnaUtm = (zone: 31 | 32, minLng: string, maxLng: string): DraftSystem => ({
  code: `minna_utm_${zone}n`,
  label: `Minna / UTM zone ${zone}N`,
  epsg: zone === 31 ? 26331 : 26332,
  proj4: `+proj=utm +zone=${zone} ${CLARKE_1880_RGS} ${MINNA_TO_WGS84} +units=m +no_defs`,
  transformation: MINNA_TRANSFORMATION,
  accuracyM: '15.00',
  use: { minLng, minLat: '3.5000000', maxLng, maxLat: '14.5000000' },
  note: zone === 31 ? 'As on most Lagos survey plans' : null,
})

const minnaBelt = (
  name: 'West' | 'Mid' | 'East',
  epsg: number,
  lon0: string,
  x0: string,
  use: [string, string],
): DraftSystem => ({
  code: `minna_${name.toLowerCase()}_belt`,
  label: `Minna / Nigeria ${name} Belt`,
  epsg,
  proj4: `+proj=tmerc +lat_0=4 +lon_0=${lon0} +k=0.99975 +x_0=${x0} +y_0=0 ${CLARKE_1880_RGS} ${MINNA_TO_WGS84} +units=m +no_defs`,
  transformation: MINNA_TRANSFORMATION,
  accuracyM: '15.00',
  use: { minLng: use[0], minLat: '3.5000000', maxLng: use[1], maxLat: '14.5000000' },
  note: null,
})

const wgs84Utm = (zone: 31 | 32 | 33, minLng: string, maxLng: string): DraftSystem => ({
  code: `wgs84_utm_${zone}n`,
  label: `WGS 84 / UTM zone ${zone}N`,
  epsg: 32600 + zone,
  proj4: `+proj=utm +zone=${zone} +datum=WGS84 +units=m +no_defs`,
  transformation: 'None needed (already WGS 84)',
  accuracyM: '0.00',
  use: { minLng, minLat: '3.5000000', maxLng, maxLat: '14.5000000' },
  note: null,
})

export const DRAFT_COORDINATE_SYSTEMS = {
  minna_utm_31n: minnaUtm(31, '2.5000000', '6.0000000'),
  minna_utm_32n: minnaUtm(32, '6.0000000', '12.0000000'),
  minna_west_belt: minnaBelt('West', 26391, '4.5', '230738.26', ['2.5000000', '6.5000000']),
  minna_mid_belt: minnaBelt('Mid', 26392, '8.5', '670553.98', ['6.5000000', '10.5000000']),
  minna_east_belt: minnaBelt('East', 26393, '12.5', '1110369.7', ['10.5000000', '15.0000000']),
  wgs84_utm_31n: wgs84Utm(31, '2.5000000', '6.0000000'),
  wgs84_utm_32n: wgs84Utm(32, '6.0000000', '12.0000000'),
  wgs84_utm_33n: wgs84Utm(33, '12.0000000', '15.0000000'),
} as const satisfies Record<string, DraftSystem>

export type DraftSystemCode = keyof typeof DRAFT_COORDINATE_SYSTEMS

/** Lagos (journey, board) and the FCT (spec question 10: Idu is east of 6°E); no other state yet. */
export const DRAFT_DEFAULTS: readonly { state: NigerianState; code: DraftSystemCode }[] = [
  { state: 'Lagos', code: 'minna_utm_31n' },
  { state: 'FCT', code: 'minna_utm_32n' },
]

/** The columns of a draft system's row (version 1, offered, unverified). */
export function draftRow(system: DraftSystem) {
  return {
    code: system.code,
    version: 1,
    label: system.label,
    epsg: system.epsg,
    proj4: system.proj4,
    transformation: system.transformation,
    accuracyM: system.accuracyM,
    useMinLng: system.use.minLng,
    useMinLat: system.use.minLat,
    useMaxLng: system.use.maxLng,
    useMaxLat: system.use.maxLat,
    note: system.note,
    source: SOURCE,
    offered: true,
  }
}

/**
 * The draft systems and defaults, for the local seed. Safe to run again, and leaves alone any
 * row 0027 (the confirmed list) wrote first.
 */
export async function seedDraftCoordinateSystems(db: DbOrTx): Promise<void> {
  await db
    .insert(coordinateSystems)
    .values(Object.values(DRAFT_COORDINATE_SYSTEMS).map(draftRow))
    .onConflictDoNothing({ target: [coordinateSystems.code, coordinateSystems.version] })
  await db
    .insert(coordinateSystemDefaults)
    .values(
      DRAFT_DEFAULTS.map((d) => ({
        state: d.state,
        coordinateSystemCode: d.code,
        effectiveFrom: '2026-11-29',
        source: SOURCE,
      })),
    )
    .onConflictDoNothing({
      target: coordinateSystemDefaults.state,
      where: sql`${coordinateSystemDefaults.effectiveTo} is null`,
    })
}

/** Whether any offered system is still unverified, so the seed can say the list is a draft. */
export async function draftSystemsOffered(db: DbOrTx): Promise<boolean> {
  const [row] = await db
    .select({ id: coordinateSystems.id })
    .from(coordinateSystems)
    .where(and(eq(coordinateSystems.offered, true), isNull(coordinateSystems.verifiedBy)))
    .limit(1)
  return row !== undefined
}
