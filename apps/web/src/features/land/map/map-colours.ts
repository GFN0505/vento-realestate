import type { ParcelMapFeature } from '@vento/shared'

/*
 * The map's colours, read from the design tokens at run time (no hex in components), so dark
 * mode and any token change follow. Leaflet draws SVG with attribute colours, which can't take
 * `var(--…)`, so the values are read once per theme.
 */

export type MapTone = 'emerald' | 'blue' | 'rose' | 'slate'

export type MapColours = Record<MapTone, string> & {
  /** A boundary being edited or shown on its own: the primary action colour. */
  line: string
  /** Its fill (drawn faint): the brand violet. */
  fill: string
  /** Beacon dots: the card surface, so they read on tiles and on the plain grid. */
  dot: string
}

const TOKENS = {
  emerald: '--status-emerald',
  blue: '--status-blue',
  rose: '--status-rose',
  slate: '--status-slate',
  line: '--primary',
  fill: '--brand',
  dot: '--card',
} as const satisfies Record<keyof MapColours, string>

/** Every map colour as the page's tokens give it now (call again after a theme change). */
export function readMapColours(root: Element = document.documentElement): MapColours {
  const style = getComputedStyle(root)
  const entries = Object.entries(TOKENS).map(([key, token]) => [
    key,
    style.getPropertyValue(token).trim(),
  ])
  return Object.fromEntries(entries) as MapColours
}

/**
 * A parcel's colour on the map (LandTitle board): rose while an encumbrance blocks sales, emerald
 * once titled, blue while a title stage is under way, slate otherwise. The legend and the side
 * panel say the same in words, so colour is never alone.
 */
export function featureTone(
  feature: Pick<ParcelMapFeature, 'status' | 'inProgress' | 'encumbrance'>,
): MapTone {
  if (feature.encumbrance.blocked) return 'rose'
  if (feature.status === 'titled') return 'emerald'
  // The server's flag is the list's In progress chip, so the map and the chip always agree.
  if (feature.inProgress) return 'blue'
  return 'slate'
}

const byTheme = new Map<'light' | 'dark', MapColours>()

/** The colours for a theme, read once it's applied (the page's `dark` class is already set). */
export function coloursFor(dark: boolean): MapColours {
  const theme = dark ? 'dark' : 'light'
  const known = byTheme.get(theme)
  if (known) return known
  const read = readMapColours()
  // Before the stylesheet is in (a test, a first paint) nothing is cached.
  if (Object.values(read).every(Boolean)) byTheme.set(theme, read)
  return read
}
