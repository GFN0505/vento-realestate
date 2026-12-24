import {
  type AreaComparison,
  type BoundaryOverlap,
  HIDDEN_OVERLAP_MESSAGE,
  type OverlapResult,
} from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'
import { hectaresText } from '../land-words'

/*
 * Every word the boundary shows (slice 3 plan §8): the grid, the paste, the result line, the
 * overlap and placement warnings, the sheet and the tab. The server's refusals carry their own
 * copy (outside Nigeria, too large, a withdrawn system, stale); these are the rest.
 */

export const BOUNDARY_COPY = {
  section: 'Boundary (optional)',
  sectionHint: 'Type or paste the beacons from the survey plan.',
  tab: 'Boundary',
  add: 'Add boundary',
  edit: 'Edit boundary',
  save: 'Save boundary',
  remove: 'Remove boundary',
  saved: 'Boundary saved',
  removed: 'Boundary removed',
  system: 'Coordinate system',
  systemNone: 'Choose a coordinate system',
  beacons: 'Beacons',
  beacon: 'Beacon',
  easting: 'Easting (m)',
  northing: 'Northing (m)',
  side: 'Side (m)',
  addBeacon: 'Add beacon',
  removeBeacon: 'Remove',
  paste: 'Paste from Excel',
  pasteHint: "Copy the beacon table from Excel or the survey plan's spreadsheet and paste it here.",
  pasteLabel: 'Beacon table',
  pasteUse: 'Use these beacons',
  planArea: 'Area on survey plan',
  swap: 'Swap easting and northing',
  openIt: 'Open it',
  checking: 'Checking for overlaps…',
  checkFailed: "Overlaps couldn't be checked just now. The area is worked out on your device.",
  tryAgain: 'Try again',
  empty:
    'No boundary yet. Type or paste the beacons from the survey plan to see this parcel on the map.',
  emptyViewer: 'No boundary recorded yet.',
  loadError: "The boundary couldn't load. Check your connection and try again.",
  readOnly: 'Only Land & legal can change boundaries. Ask your organization owner.',
  description: 'The beacons from the survey plan, in its coordinate system.',
} as const

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** "Beacon 3" for a row without a label (the shared beaconName, for a draft's index). */
export const beaconLabel = (label: string, index: number) => label.trim() || `Beacon ${index + 1}`

/** "4.18 ha", or "450 m²" below 0.1 ha, where hectares would round it away. */
export function areaText(sqm: string): string {
  const rounded = Math.round(Number(sqm))
  if (rounded >= 1000) return hectaresText(sqm)
  return `${rounded.toLocaleString('en-NG')} m²`
}

export type ResultLine = { text: string; tone: 'match' | 'warning' | 'plain' }

/**
 * The area check (plan §8): "4.18 ha worked out from 5 beacons · 4.20 ha on the survey plan ·
 * 0.5% difference · Matches the survey plan", or amber when it's more than 1% out.
 */
export function resultLine(
  areaSqm: string,
  beaconCount: number,
  comparison: AreaComparison | null,
): ResultLine {
  const worked = `${areaText(areaSqm)} worked out from ${plural(beaconCount, 'beacon', 'beacons')}`
  if (!comparison) return { text: worked, tone: 'plain' }
  const target = areaText(comparison.targetSqm)
  const plan = comparison.against === 'survey_plan'
  const difference = `${comparison.differencePercent}% difference`
  if (comparison.withinTolerance) {
    const against = plan ? `${target} on the survey plan` : `${target}, this parcel's size`
    const verdict = plan ? 'Matches the survey plan' : "Matches this parcel's size"
    return { text: [worked, against, difference, verdict].join(' · '), tone: 'match' }
  }
  const more = Number(areaSqm) > Number(comparison.targetSqm) ? 'more' : 'less'
  const than = plan ? `the ${target} on the survey plan` : `this parcel's size, ${target}`
  return {
    text: `${areaText(areaSqm)} from the beacons is ${comparison.differencePercent}% ${more} than ${than}. Check the beacons and the coordinate system.`,
    tone: 'warning',
  }
}

/** "Overlaps Victoria Gardens tract by about 0.12 ha. Check both survey plans." */
export function overlapLine(overlap: Pick<BoundaryOverlap, 'name' | 'overlapSqm'>): string {
  if (overlap.overlapSqm === null) return `May overlap ${overlap.name}. Check both survey plans.`
  return `Overlaps ${overlap.name} by about ${areaText(overlap.overlapSqm)}. Check both survey plans.`
}

export const HIDDEN_OVERLAP_LINE = HIDDEN_OVERLAP_MESSAGE
export const MORE_OVERLAPS_LINE =
  'More than 100 parcels are close by, so only the nearest 100 were checked.'

/** Beacons in Nigeria but outside the parcel's state: probably swapped, or another system. */
export const outsideStateLine = (state: string) =>
  `These beacons aren't in ${state === 'FCT' ? 'the FCT' : state}. Check the coordinate system, or whether easting and northing are swapped.`

export const outsideAreaOfUseLine = (systemLabel: string) =>
  `These beacons are outside where ${systemLabel} is used. Check the coordinate system on the survey plan.`

/** "Minna / UTM zone 31N · shown on the map to within about 15 m; the beacons are the legal boundary". */
export function accuracyLine(system: { label: string; accuracyM: string }): string {
  const metres = Math.round(Number(system.accuracyM))
  return metres > 0
    ? `${system.label} · shown on the map to within about ${metres} m; the beacons are the legal boundary`
    : `${system.label} · the beacons are the legal boundary`
}

/** "Set by Ngozi Adeyemi · 12 Dec 2026". */
export const setByLine = (name: string, at: string) => `Set by ${name} · ${formatDate(at)}`

/** The toast's second line after a save that overlaps something; null when nothing does. */
export function savedOverlapNote(findings: OverlapResult): string | null {
  const [first, ...rest] = findings.overlaps
  if (first && rest.length === 0) {
    return first.overlapSqm === null
      ? `It may overlap ${first.name}. Check both survey plans.`
      : `It overlaps ${first.name} by about ${areaText(first.overlapSqm)}. Check both survey plans.`
  }
  if (first) return `It overlaps ${findings.overlaps.length} parcels. Check both survey plans.`
  return findings.hiddenOverlap ? HIDDEN_OVERLAP_MESSAGE : null
}

export const removeTitle = 'Remove this boundary?'
export const removeBody = (parcelName: string, beaconCount: number) =>
  `${parcelName}'s ${plural(beaconCount, 'beacon', 'beacons')} come off the map. The survey plan stays in the vault, and the beacons stay in the activity.`

/** Pasting over beacons already in the grid asks first. */
/** Under the grid: "Closing side, SC/LA 4414 to SC/LA 4410: 147.7 m". */
export const closingSideLine = (side: { from: string; to: string; metres: string }) =>
  `Closing side, ${side.from} to ${side.to}: ${side.metres} m`

export const replaceTitle = (count: number) =>
  `Replace the ${plural(count, 'beacon', 'beacons')} you have?`
export const replaceBody = (count: number) =>
  count === 1
    ? 'The pasted beacon takes their place.'
    : `The ${count} pasted beacons take their place.`
export const replaceConfirm = 'Replace beacons'

/** The paste dialog's count once something readable is in it: "5 beacons found". */
export const foundLine = (count: number) => `${plural(count, 'beacon', 'beacons')} found`
