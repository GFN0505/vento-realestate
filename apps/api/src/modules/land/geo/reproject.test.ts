import proj4 from 'proj4'
import { describe, expect, it } from 'vitest'
import { SEEDED_COORDINATE_SYSTEMS, type SeededSystem } from '@/test/coordinate-systems'
import { beaconsAround, gridToWgs84, placeBeacons, wgs84ToGrid } from './reproject'

// Fixture sources. PROJ's cs2cs was not installed where these tests were written (`which cs2cs`
// found nothing), so instead of numbers computed once by cs2cs, the reprojection is checked
// against independently published reference points and an independent implementation:
//   1. IOGP Publication 373-7-2 (Geomatics Guidance Note 7, part 2), Transverse Mercator worked
//      example: OSGB 1936 / British National Grid, 50°30′N 0°30′E → E 577274.99, N 69740.50.
//   2. Snyder, Map Projections: A Working Manual (USGS Professional Paper 1395, 1987), the
//      ellipsoidal Transverse Mercator example: Clarke 1866, 40°30′N 73°30′W, central meridian
//      75°W, k0 0.9996 → x 127106.5 m, y 4484124.4 m.
//   3. IOGP 373-7-2, Position Vector transformation example (EPSG method 9606), WGS 72 → WGS 84:
//      (3657660.66, 255768.55, 5201382.11) → (3657660.78, 255778.43, 5201387.75).
//   4. The seeded systems' own definitions (EPSG registry via epsg.io, migration 0027): each false origin maps to its
//      false easting and northing.
//   5. Minna → WGS 84 (EPSG:1168, a geocentric translation) worked out in this file from first
//      principles (geodetic → geocentric → translate → geodetic), compared with the stored
//      definitions at Lagos, Abuja and Maiduguri to 1e-7°.
// If a surveyor later reviews the list, add cs2cs output for the reviewed rows here.

const MINNA_GEOGRAPHIC = '+proj=longlat +a=6378249.145 +rf=293.465 +no_defs'
const WGS84 = '+proj=longlat +datum=WGS84 +no_defs'
const withoutShift = (def: string) => def.replace(/ \+towgs84=\S+/, '')

const systems = Object.values(SEEDED_COORDINATE_SYSTEMS) as SeededSystem[]
const minna = systems.filter((s) => s.proj4.includes('towgs84'))

describe('proj4 against published reference points', () => {
  it('matches IOGP Guidance Note 7-2’s Transverse Mercator example to 1 cm', () => {
    const bng =
      '+proj=tmerc +lat_0=49 +lon_0=-2 +k=0.9996012717 +x_0=400000 +y_0=-100000 +ellps=airy +units=m +no_defs'
    const [e, n] = proj4('+proj=longlat +ellps=airy +no_defs', bng, [0.5, 50.5])
    expect(e).toBeCloseTo(577274.99, 1)
    expect(Math.abs((e ?? 0) - 577274.99)).toBeLessThan(0.01)
    expect(Math.abs((n ?? 0) - 69740.5)).toBeLessThan(0.01)
  })

  it('matches Snyder’s ellipsoidal Transverse Mercator example to 0.1 m', () => {
    const tm =
      '+proj=tmerc +lat_0=0 +lon_0=-75 +k=0.9996 +x_0=0 +y_0=0 +ellps=clrk66 +units=m +no_defs'
    const [x, y] = proj4('+proj=longlat +ellps=clrk66 +no_defs', tm, [-73.5, 40.5])
    expect(Math.abs((x ?? 0) - 127106.5)).toBeLessThan(0.1)
    expect(Math.abs((y ?? 0) - 4484124.4)).toBeLessThan(0.1)
  })

  it('matches IOGP Guidance Note 7-2’s position vector example to 1 cm', () => {
    const [x, y, z] = proj4(
      '+proj=geocent +ellps=WGS72 +towgs84=0,0,4.5,0,0,0.554,0.219 +units=m +no_defs',
      '+proj=geocent +datum=WGS84 +units=m +no_defs',
      [3657660.66, 255768.55, 5201382.11],
    )
    expect(Math.abs((x ?? 0) - 3657660.78)).toBeLessThan(0.01)
    expect(Math.abs((y ?? 0) - 255778.43)).toBeLessThan(0.01)
    expect(Math.abs((z ?? 0) - 5201387.75)).toBeLessThan(0.01)
  })
})

describe('the seeded systems’ definitions', () => {
  it.each(systems.map((s) => [s.label, s] as const))(
    'puts %s’s false origin where its parameters say',
    (_, s) => {
      const def = withoutShift(s.proj4)
      const lon0 = Number(/\+lon_0=(\S+)/.exec(def)?.[1] ?? NaN)
      const zone = Number(/\+zone=(\d+)/.exec(def)?.[1] ?? NaN)
      const origin: [number, number] = Number.isNaN(zone) ? [lon0, 4] : [zone * 6 - 183, 0]
      const falseEasting = Number.isNaN(zone) ? Number(/\+x_0=(\S+)/.exec(def)?.[1]) : 500000
      const geographic = s.proj4.includes('WGS84') ? WGS84 : MINNA_GEOGRAPHIC
      const [e, n] = proj4(geographic, def, origin)
      expect(Math.abs((e ?? 0) - falseEasting)).toBeLessThan(0.001)
      expect(Math.abs(n ?? 1)).toBeLessThan(0.001)
    },
  )
})

// --- An independent Minna → WGS 84 (geocentric translation, EPSG:1168) -----------------------

type Ellipsoid = { a: number; f: number }
const CLARKE_1880_RGS: Ellipsoid = { a: 6378249.145, f: 1 / 293.465 }
const WGS84_ELLIPSOID: Ellipsoid = { a: 6378137, f: 1 / 298.257223563 }
const rad = (d: number) => (d * Math.PI) / 180
const deg = (r: number) => (r * 180) / Math.PI

function toGeocentric([lng, lat]: [number, number], { a, f }: Ellipsoid): [number, number, number] {
  const e2 = f * (2 - f)
  const n = a / Math.sqrt(1 - e2 * Math.sin(rad(lat)) ** 2)
  return [
    n * Math.cos(rad(lat)) * Math.cos(rad(lng)),
    n * Math.cos(rad(lat)) * Math.sin(rad(lng)),
    n * (1 - e2) * Math.sin(rad(lat)),
  ]
}

function toGeodetic([x, y, z]: [number, number, number], { a, f }: Ellipsoid): [number, number] {
  const e2 = f * (2 - f)
  const p = Math.hypot(x, y)
  let lat = Math.atan2(z, p * (1 - e2))
  for (let i = 0; i < 20; i++) {
    const n = a / Math.sqrt(1 - e2 * Math.sin(lat) ** 2)
    const h = p / Math.cos(lat) - n
    lat = Math.atan2(z, p * (1 - (e2 * n) / (n + h)))
  }
  return [deg(Math.atan2(y, x)), deg(lat)]
}

/** Minna (Clarke 1880 RGS) → WGS 84 with dX −92, dY −93, dZ +122 m. */
function minnaToWgs84(point: [number, number]): [number, number] {
  const [x, y, z] = toGeocentric(point, CLARKE_1880_RGS)
  return toGeodetic([x - 92, y - 93, z + 122], WGS84_ELLIPSOID)
}

const PLACES: { name: string; minna: [number, number] }[] = [
  { name: 'Lagos', minna: [3.3792, 6.5244] },
  { name: 'Abuja', minna: [7.4951, 9.0579] },
  { name: 'Maiduguri', minna: [13.1571, 11.8311] },
]

const inUse = (s: SeededSystem, [lng, lat]: [number, number]) =>
  lng >= Number(s.use.minLng) &&
  lng <= Number(s.use.maxLng) &&
  lat >= Number(s.use.minLat) &&
  lat <= Number(s.use.maxLat)

describe('Minna grids to WGS 84', () => {
  const cases = minna.flatMap((s) =>
    PLACES.filter((p) => inUse(s, p.minna)).map((p) => [s.label, p.name, s, p] as const),
  )

  it('covers Lagos, Abuja and Maiduguri', () => {
    expect(new Set(cases.map((c) => c[1]))).toEqual(new Set(['Lagos', 'Abuja', 'Maiduguri']))
  })

  it.each(cases)(
    'takes %s at %s to the independently worked WGS 84 point within 1e-7°',
    (_, __, s, p) => {
      const [e, n] = proj4(MINNA_GEOGRAPHIC, withoutShift(s.proj4), p.minna)
      const [lng, lat] = gridToWgs84(s.proj4, e ?? 0, n ?? 0)
      const [expectedLng, expectedLat] = minnaToWgs84(p.minna)
      expect(Math.abs(lng - expectedLng)).toBeLessThan(1e-7)
      expect(Math.abs(lat - expectedLat)).toBeLessThan(1e-7)
    },
  )

  it('goes back to the same grid point to the millimetre', () => {
    const s = SEEDED_COORDINATE_SYSTEMS.minna_utm_31n
    const [lng, lat] = gridToWgs84(s.proj4, 587663.645, 714887.359)
    const [e, n] = wgs84ToGrid(s.proj4, lng, lat)
    expect(Math.abs(e - 587663.645)).toBeLessThan(0.001)
    expect(Math.abs(n - 714887.359)).toBeLessThan(0.001)
  })
})

const row = (s: SeededSystem) => ({
  proj4: s.proj4,
  label: s.label,
  useMinLng: s.use.minLng,
  useMinLat: s.use.minLat,
  useMaxLng: s.use.maxLng,
  useMaxLat: s.use.maxLat,
})
const offsets: [string, string][] = [
  ['0', '0'],
  ['100', '0'],
  ['100', '100'],
  ['0', '100'],
]

describe('placeBeacons', () => {
  it('puts Plot 22 in Lagos, with a 7 dp ring, its bbox and centroid', () => {
    const s = SEEDED_COORDINATE_SYSTEMS.minna_utm_31n
    const beacons = beaconsAround(s.proj4, [3.792, 6.468], offsets)
    const placed = placeBeacons(row(s), beacons)
    expect(placed.ring).toHaveLength(4)
    for (const [lng, lat] of placed.ring) {
      expect(lng).toBeCloseTo(3.792, 2)
      expect(lat).toBeCloseTo(6.468, 2)
      expect(Math.round(lng * 1e7) / 1e7).toBe(lng)
    }
    const [w, south, e, n] = placed.bbox
    expect(w).toBeLessThan(e)
    expect(south).toBeLessThan(n)
    expect(placed.centroid[0]).toBeGreaterThan(w)
    expect(placed).toMatchObject({ outsideAreaOfUse: false, swapSuggested: false })
  })

  it('refuses beacons outside Nigeria in the chosen system, naming it', () => {
    const lagos = beaconsAround(
      SEEDED_COORDINATE_SYSTEMS.minna_utm_31n.proj4,
      [3.792, 6.468],
      offsets,
    )
    expect(() => placeBeacons(row(SEEDED_COORDINATE_SYSTEMS.wgs84_utm_33n), lagos)).toThrow(
      expect.objectContaining({
        code: 'BAD_REQUEST',
        message:
          "These beacons aren't in Nigeria in WGS 84 / UTM zone 33N. Check the coordinate system, or whether easting and northing are swapped.",
        data: { reason: 'outside_nigeria', swapSuggested: false },
      }),
    )
  })

  it('suggests swapping when easting and northing were typed the wrong way round', () => {
    const s = SEEDED_COORDINATE_SYSTEMS.minna_utm_32n
    const idu = beaconsAround(s.proj4, [7.32, 9.045], offsets)
    const swapped = idu.map((b) => ({ ...b, easting: b.northing, northing: b.easting }))
    expect(() => placeBeacons(row(s), swapped)).toThrow(
      expect.objectContaining({ data: { reason: 'outside_nigeria', swapSuggested: true } }),
    )
  })

  it('warns, without refusing, when the beacons are in Nigeria but outside the system’s area', () => {
    const s = SEEDED_COORDINATE_SYSTEMS.minna_utm_31n
    const eastOfSix = beaconsAround(s.proj4, [6.3, 6.3], offsets)
    expect(placeBeacons(row(s), eastOfSix).outsideAreaOfUse).toBe(true)
  })

  it.each([
    ['Minna / UTM zone 31N', SEEDED_COORDINATE_SYSTEMS.minna_utm_31n, [3.792, 6.468]],
    ['Minna / Nigeria West Belt', SEEDED_COORDINATE_SYSTEMS.minna_west_belt, [3.387, 6.556]],
  ] as const)(
    'catches swapped Lagos beacons in %s by the state, and suggests the swap',
    (_, s, centre) => {
      const lagos = beaconsAround(s.proj4, [centre[0], centre[1]], offsets)
      const swapped = lagos.map((b) => ({ ...b, easting: b.northing, northing: b.easting }))
      // Still in Nigeria and the system's area: only the state tells it's wrong.
      expect(placeBeacons(row(s), swapped)).toMatchObject({
        outsideAreaOfUse: false,
        outsideState: false,
        swapSuggested: false,
      })
      expect(placeBeacons(row(s), swapped, 'Lagos')).toMatchObject({
        outsideState: true,
        swapSuggested: true,
      })
      expect(placeBeacons(row(s), lagos, 'Lagos')).toMatchObject({
        outsideState: false,
        swapSuggested: false,
      })
    },
  )
})
