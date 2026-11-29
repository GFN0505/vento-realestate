import type { Beacon, BoundaryInput } from '@vento/shared'
import { beaconsAround, type LngLat } from './geo/reproject'
import { lagosToday } from './land-access'

// Boundaries for the land tests: fictional survey plans made from a WGS 84 centre and offsets in
// metres, the way the golden-thread seed makes them (seed-land-data.ts).

/** Plot 22, Folu Ayo's offsets (plan §9): 41,790.07 m², 4.18 ha. */
export const PLOT22_OFFSETS: [string, string][] = [
  ['-82.98', '65.69'],
  ['127.93', '80.21'],
  ['181.17', '-58.09'],
  ['53.25', '-113.41'],
  ['-100.96', '-80.91'],
]
export const PLOT22_LABELS = ['SC/LA 4410', 'SC/LA 4411', 'SC/LA 4412', 'SC/LA 4413', 'SC/LA 4414']
export const PLOT22_CENTRE: LngLat = [3.792, 6.468]

type System = { id: string; proj4: string }

export function plot22Beacons(system: System, centre: LngLat = PLOT22_CENTRE): Beacon[] {
  return beaconsAround(system.proj4, centre, PLOT22_OFFSETS, PLOT22_LABELS)
}

/** A square of `side` metres with its south-west corner `shift` metres from the centre. */
export function squareBeacons(
  system: System,
  centre: LngLat,
  side: number,
  shift: [number, number] = [0, 0],
): Beacon[] {
  const [x, y] = shift
  const at = (dx: number, dy: number): [string, string] => [
    (x + dx).toFixed(2),
    (y + dy).toFixed(2),
  ]
  return beaconsAround(system.proj4, centre, [at(0, 0), at(side, 0), at(side, side), at(0, side)])
}

/** The input the sheet sends for these beacons. */
export function boundaryOf(
  system: System,
  beacons: readonly Beacon[],
  surveyPlanArea?: { value: string; unit: 'ha' | 'sqm' },
): BoundaryInput {
  return {
    coordinateSystemId: system.id,
    beacons: beacons.map((b) => ({ label: b.label, easting: b.easting, northing: b.northing })),
    ...(surveyPlanArea && { surveyPlanArea }),
  }
}

/** "2026-12-29" for 30: a date counted from today (Lagos), so tests never expire. */
export function daysFromToday(days: number): string {
  const d = new Date(`${lagosToday()}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}
