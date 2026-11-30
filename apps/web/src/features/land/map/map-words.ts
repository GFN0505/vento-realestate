import type { MapTone } from './map-colours'

/*
 * The maps' words (slice 3 plan §8): the parcels list's Map view, the Boundary tab and the Edit
 * boundary preview. They ride the map chunks, never the list or Home.
 */

const plural = (n: number, one: string, many: string) =>
  `${n.toLocaleString('en-NG')} ${n === 1 ? one : many}`

export const MAP_COPY = {
  /** Tiles are configured but none loaded: the boundaries still draw on the grid. */
  streetMapFailed: "Street map didn't load. The boundary is drawn from the beacons.",
  /** No tiles configured here (development, a deployment without a provider). */
  noStreetMap: 'No street map here. The boundary is drawn from the beacons.',
  previewOffline: 'Map preview needs a connection. The area is worked out on your device.',
  loadError: "The map didn't load. Check your connection and try again.",
  tryAgain: 'Try again',
  selected: 'Selected parcel',
  picker: 'Parcel',
  pickerNone: 'Pick a parcel',
  pickHint: 'Choose a parcel on the map, or pick one here.',
  openParcel: 'Open parcel',
  size: 'Size',
  stage: 'Title stage',
  encumbrance: 'Encumbrance',
  empty:
    "No parcels have a boundary yet. Add the beacons on a parcel's Boundary tab to see it on the map.",
  filteredEmpty: 'No parcels with a boundary match these filters.',
  key: 'Key',
  showAll: 'Show',
  /** A preview with no beacons yet (Add boundary). */
  emptyPreview: 'The boundary appears here as you add beacons.',
} as const

export const LEGEND: readonly { tone: MapTone; label: string }[] = [
  { tone: 'emerald', label: 'Titled' },
  { tone: 'blue', label: 'In progress' },
  { tone: 'rose', label: 'Blocking sales' },
  { tone: 'slate', label: 'Not started' },
]

/**
 * The first view's chip for parcels outside it (U6): "Idu family land is in Abuja Municipal",
 * or "2 parcels are elsewhere".
 */
export function elsewhereLine(outside: readonly { name: string; lga: string }[]): string {
  const [one] = outside
  return outside.length === 1 && one
    ? `${one.name} is in ${one.lga}`
    : `${outside.length} parcels are elsewhere`
}

/** The map's accessible name: "Map of 4 parcels". */
export const parcelsMapLabel = (count: number) => `Map of ${plural(count, 'parcel', 'parcels')}`

/** "Map of Plot 22, Folu Ayo's boundary". */
export const boundaryMapLabel = (name: string) => `Map of ${name}'s boundary`

/** "4 of 6 parcels have a boundary. Add the beacons on a parcel's Boundary tab to see the others." */
export function withoutBoundaryLine(withBoundary: number, without: number): string {
  const all = withBoundary + without
  const have = withBoundary === 1 ? 'has' : 'have'
  return `${withBoundary.toLocaleString('en-NG')} of ${plural(all, 'parcel', 'parcels')} ${have} a boundary. Add the beacons on a parcel's Boundary tab to see the others.`
}

/** "Showing 200 of 812 parcels here. Zoom in or filter to see the rest." */
export const capLine = (shown: number, total: number) =>
  `Showing ${shown.toLocaleString('en-NG')} of ${plural(total, 'parcel', 'parcels')} here. Zoom in or filter to see the rest.`
