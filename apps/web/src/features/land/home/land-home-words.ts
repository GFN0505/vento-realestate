import { type EncumbranceType, type LandHome, STALLED_AFTER_DAYS } from '@vento/shared'
import { formatDate, lagosParts } from '@vento/ui/lib/format'
import { compactNaira } from '@/features/projects/costs/money-words'

/* Land & legal home copy (spec "Role homes"), beside the queue's own words in land-queue.ts. */

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** The tile's line: "1 stalled over 90 days". */
export const stalledLine = (stalled: number): string =>
  stalled === 0
    ? `None stalled over ${STALLED_AFTER_DAYS} days`
    : `${stalled} stalled over ${STALLED_AFTER_DAYS} days`

export const parcelsCount = (n: number): string => plural(n, 'parcel', 'parcels')

/** How long a parcel has sat at its stage: "today", "1 day", "94 days". */
export const sinceText = (days: number): string =>
  days <= 0 ? 'today' : plural(days, 'day', 'days')

/** The blocking tile's line: "Oldest since 4 Nov 2026", or "Nothing blocks sales". */
export const blockingLine = (blocked: number, oldest: string | null): string =>
  blocked === 0 || !oldest ? 'Nothing blocks sales' : `Oldest since ${formatDate(oldest)}`

/**
 * Sales' units on blocked land (Sales slice 1): "24 units · ₦600m", or "3 units · no prices yet";
 * null with none, so the tile keeps its one line.
 */
export function unitsBlockedLine(units: LandHome['encumbrances']['unitsBlocked']): string | null {
  if (!units || units.count === 0) return null
  const what = units.count === 1 ? '1 unit' : `${units.count.toLocaleString('en-NG')} units`
  const priced = units.count - units.unpriced
  return `${what} · ${priced > 0 ? compactNaira(units.value) : 'no prices yet'}`
}

/** "Sep 2026": when a claim without a next date began, on the Encumbrances panel. */
export function monthYear(date: string): string {
  const p = lagosParts(date)
  return p ? `${p.m} ${p.y}` : date
}

/** A court order is served; a caveat, lien, family dispute or mortgage is lodged. */
export const servedWord = (type: EncumbranceType): string =>
  type === 'court_order' ? 'Served' : 'Lodged'

export const LAND_HOME_COPY = {
  firstParcel: 'Add your first parcel',
  noParcels: 'No parcels yet',
  loadError: "Land & title couldn't load. Check your connection and try again.",
  pipelineEmpty: 'No titles under way. Parcels show here once a title stage starts.',
  pipelineNoParcels: 'Parcels show here as their titles move, stage by stage.',
  titled: 'Titled',
  uploadDocument: 'Upload document',
  encumbrancesEmpty: 'No claims on any parcel.',
  /** The tile's phone label: whole words, no hyphen; the full name stays its accessible name. */
  encumbrancesShort: 'Blocking sales',
} as const
