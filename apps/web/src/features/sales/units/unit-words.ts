import {
  ENCUMBRANCE_WORDS,
  UNIT_STATUS_LABELS,
  type UnitBlock,
  type UnitCounts,
  type UnitGridFilter,
  type UnitListFilter,
  type UnitStatus,
} from '@vento/shared'
import { compactNaira } from '@/features/projects/costs/money-words'

/* Sales → Units copy (spec "UI copy") and the rules the tiles and rows read. */

const plural = (n: number, one: string, many: string) =>
  `${n.toLocaleString('en-NG')} ${n === 1 ? one : many}`

export const unitsCount = (n: number) => plural(n, 'unit', 'units')

/** How a tile and a row look: a stored status, or Blocked (available on blocked land). */
export type UnitLook = 'available' | 'reserved' | 'sold' | 'not_released' | 'blocked'

const SOLD: readonly UnitStatus[] = ['subscribed', 'allocated', 'handed_over']

/** A tile is blocked when it's available and the project's land blocks sales (decision 0027). */
export function unitLook(status: UnitStatus, blocked: boolean): UnitLook {
  if (status === 'available') return blocked ? 'blocked' : 'available'
  if (status === 'reserved' || status === 'not_released') return status
  return 'sold'
}

/** The words on a tile and in a row: never colour alone. */
export function statusWords(status: UnitStatus, blocked: boolean): string {
  return unitLook(status, blocked) === 'blocked' ? 'Blocked' : UNIT_STATUS_LABELS[status]
}

/** StatusBadge tones (DESIGN-NOTES): available carries the brand outline, not a status colour. */
export const LOOK_TONE = {
  available: null,
  reserved: 'amber',
  sold: 'blue',
  not_released: 'slate',
  blocked: 'rose',
} as const satisfies Record<UnitLook, 'amber' | 'blue' | 'slate' | 'rose' | null>

/** Does a tile match the Status chip? Non-matching tiles dim; blocks keep their shape. */
export function matchesStatus(
  filter: UnitGridFilter | UnitListFilter | undefined,
  tile: { status: UnitStatus; listPrice: string | null },
  blocked: boolean,
): boolean {
  if (!filter || filter === 'archived') return true
  // As the server counts them (units-read.ts): Available leaves blocked units out, and No price
  // is an available unit without one.
  if (filter === 'available') return tile.status === 'available' && !blocked
  if (filter === 'blocked') return tile.status === 'available' && blocked
  if (filter === 'no_price') return tile.status === 'available' && tile.listPrice === null
  if (filter === 'sold') return SOLD.includes(tile.status)
  return tile.status === filter
}

/** "180 m²", "142.5 m²": the stored 2-dp text without trailing zeros. */
export function sqm(size: string): string {
  const [whole = '0', fraction = ''] = size.split('.')
  const kept = fraction.replace(/0+$/, '')
  return `${Number(whole).toLocaleString('en-NG')}${kept ? `.${kept}` : ''} m²`
}

/**
 * A tile's price: "₦85m", or "No price" for an available unit without one on the current list.
 * A sold unit with no list price (an imported sale has none) shows none: "No price" read as
 * something to fix (design review). The tile's status already says Sold.
 */
export function tilePrice(listPrice: string | null, status: UnitStatus = 'available'): string {
  if (listPrice) return compactNaira(listPrice)
  return SOLD.includes(status) ? '' : 'No price'
}

/** "Victoria Gardens Phase 2 · 60 units · 38 sold · 6 reserved · 16 available". */
export function unitsLine(projectName: string, counts: UnitCounts): string {
  if (counts.total === 0) return projectName
  return [
    projectName,
    unitsCount(counts.total),
    `${counts.sold.toLocaleString('en-NG')} sold`,
    `${counts.reserved.toLocaleString('en-NG')} reserved`,
    `${counts.available.toLocaleString('en-NG')} available`,
  ].join(' · ')
}

/**
 * The unit sheet's line: "Blocked · caveat on Plot 22. New sales are refused until it's
 * cleared." A parcel in a company the viewer can't see is never named.
 */
export function blockedLine(block: UnitBlock): string {
  const what = ENCUMBRANCE_WORDS[block.encumbranceType]
  const on = block.parcelName ? ` on ${block.parcelName}` : ' on a parcel you can’t see'
  return `Blocked · ${what}${on}. New sales are refused until it's cleared.`
}

/** The page's rose banner: Land's block, once per project. */
export function blockedBanner(block: UnitBlock, projectName: string): string {
  const what = ENCUMBRANCE_WORDS[block.encumbranceType]
  const where = block.parcelName ?? 'a parcel in a company you can’t see'
  return `A ${what} on ${where} blocks new sales on ${projectName}. Available units can't be reserved or sold until it's cleared.`
}

export const needsParcelLine = (projectName: string) =>
  `Link the land ${projectName} sits on before selling its units.`

/** The legend's order and words (spec "UI copy"). */
export const LEGEND: readonly { look: UnitLook; label: string; count: keyof UnitCounts }[] = [
  { look: 'available', label: 'Available', count: 'available' },
  { look: 'reserved', label: 'Reserved', count: 'reserved' },
  { look: 'sold', label: 'Sold', count: 'sold' },
  { look: 'not_released', label: 'Not released', count: 'notReleased' },
  { look: 'blocked', label: 'Blocked', count: 'blocked' },
]

export const STATUS_CHIPS = [
  { value: 'all', label: 'All' },
  { value: 'available', label: 'Available' },
  { value: 'reserved', label: 'Reserved' },
  { value: 'sold', label: 'Sold' },
  { value: 'not_released', label: 'Not released' },
  { value: 'blocked', label: 'Blocked' },
  { value: 'no_price', label: 'No price' },
] as const

export const LIST_STATUS_CHIPS = [
  ...STATUS_CHIPS,
  { value: 'archived', label: 'Archived' },
] as const

export const UNITS_COPY = {
  title: 'Units',
  add: 'Add units',
  priceSheet: 'Price sheet',
  empty: 'No units yet. Units are what you sell: plots, houses, flats or shops, each with a price.',
  filtered: 'No units match these filters.',
  loadError: "Units couldn't load. Check your connection and try again.",
  pick: 'Pick a project to see its units.',
  search: 'Search units',
  noBlock: 'No block',
} as const
