import type { NigerianState } from '@vento/shared'
import type { coordinateSystems } from '@/db/schema'

// TESTS ONLY. The eight coordinate systems and two state defaults that migration
// 0027_coordinate_systems_seed.sql writes, mirrored here so tests can build systems with real
// parameters. The migration is the source of truth: coordinate-systems.migration.test.ts fails if
// the two drift apart. The app never imports this; it reads the rows.
//
// Parameters: the EPSG registry (epsg.io), checked 29 Nov 2026 (26331, 26332, 26391–26393,
// 32631–32633), with Minna to WGS 84 (2), EPSG:1168 (about 15 m, Nigeria onshore and offshore)
// as the transformation. Areas of use: EPSG's own for 26331/26332 are offshore, so they're the
// zone's or belt's width within the broad Nigeria box (UTM zones 31, 32 and 33 span 0–6°, 6–12°
// and 12–18° E; the belts split Nigeria at 6°30′ and 10°30′ E). Not surveyor-reviewed (owner's
// decision, 30 Nov 2026): a later correction is a new version row.

const CLARKE_1880_RGS = '+a=6378249.145 +rf=293.465'
const MINNA_TO_WGS84 = '+towgs84=-92,-93,122,0,0,0,0'
const MINNA_TRANSFORMATION = 'Minna to WGS 84 (2), EPSG:1168'

export type SeededSystem = {
  code: string
  label: string
  epsg: number
  proj4: string
  transformation: string
  accuracyM: string
  use: { minLng: string; minLat: string; maxLng: string; maxLat: string }
  note: string | null
}

const minnaUtm = (zone: 31 | 32, minLng: string, maxLng: string): SeededSystem => ({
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
): SeededSystem => ({
  code: `minna_${name.toLowerCase()}_belt`,
  label: `Minna / Nigeria ${name} Belt`,
  epsg,
  proj4: `+proj=tmerc +lat_0=4 +lon_0=${lon0} +k=0.99975 +x_0=${x0} +y_0=0 ${CLARKE_1880_RGS} ${MINNA_TO_WGS84} +units=m +no_defs`,
  transformation: MINNA_TRANSFORMATION,
  accuracyM: '15.00',
  use: { minLng: use[0], minLat: '3.5000000', maxLng: use[1], maxLat: '14.5000000' },
  note: null,
})

const wgs84Utm = (zone: 31 | 32 | 33, minLng: string, maxLng: string): SeededSystem => ({
  code: `wgs84_utm_${zone}n`,
  label: `WGS 84 / UTM zone ${zone}N`,
  epsg: 32600 + zone,
  proj4: `+proj=utm +zone=${zone} +datum=WGS84 +units=m +no_defs`,
  transformation: 'None needed (already WGS 84)',
  accuracyM: '0.00',
  use: { minLng, minLat: '3.5000000', maxLng, maxLat: '14.5000000' },
  note: null,
})

export const SEEDED_COORDINATE_SYSTEMS = {
  minna_utm_31n: minnaUtm(31, '2.5000000', '6.0000000'),
  minna_utm_32n: minnaUtm(32, '6.0000000', '12.0000000'),
  minna_west_belt: minnaBelt('West', 26391, '4.5', '230738.26', ['2.5000000', '6.5000000']),
  minna_mid_belt: minnaBelt('Mid', 26392, '8.5', '670553.98', ['6.5000000', '10.5000000']),
  minna_east_belt: minnaBelt('East', 26393, '12.5', '1110369.7', ['10.5000000', '15.0000000']),
  wgs84_utm_31n: wgs84Utm(31, '2.5000000', '6.0000000'),
  wgs84_utm_32n: wgs84Utm(32, '6.0000000', '12.0000000'),
  wgs84_utm_33n: wgs84Utm(33, '12.0000000', '15.0000000'),
} as const satisfies Record<string, SeededSystem>

export type SeededSystemCode = keyof typeof SEEDED_COORDINATE_SYSTEMS

/** Lagos (journey, board) and the FCT (spec question 10: Idu is east of 6°E); no other state yet. */
export const SEEDED_DEFAULTS: readonly { state: NigerianState; code: SeededSystemCode }[] = [
  { state: 'Lagos', code: 'minna_utm_31n' },
  { state: 'FCT', code: 'minna_utm_32n' },
]

/** A system's columns as a test row: version 1, offered, unverified (the factory's default). */
export function systemRow(system: SeededSystem): typeof coordinateSystems.$inferInsert {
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
    source: 'test',
    offered: true,
  }
}
