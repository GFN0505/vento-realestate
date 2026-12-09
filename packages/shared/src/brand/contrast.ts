// Brand colours that stay readable by themselves (spec *Company branding*, plan §2). Text on the
// primary colour is white when it reaches 4.5:1 (WCAG AA), else near-black ink; when neither does
// (some mid-tones) the colour used is deepened in OKLCH lightness steps of 2% until white does.
// The accent is only for rules, dots and small headings, so it needs 3:1 on white. The colour a
// person chose is stored as chosen; this works out what is drawn. Pure, no dependencies, so the
// web's colour field and the API's renderers share it.

/** "#RRGGBB", uppercase. */
export type HexColour = string

/** Text on a band that reaches 4.5:1 without being pure black. */
export const BRAND_INK = '#15172B'
export const BRAND_WHITE = '#FFFFFF'
/** No branding saved: a deep neutral ink (spec; design `price-sheet.md` §1 fixes the shade). */
export const DEFAULT_PRIMARY = '#1E2235'
/** No branding saved: a fixed muted accent (design §1, a logged departure). ≥ 3:1 on white. */
export const DEFAULT_ACCENT = '#7B84A8'
/** Fixed document colours (design §1): text, secondary text, secondary text on tints, hairlines. */
export const DOC_INK = '#15172B'
export const DOC_MUTED = '#5E6387'
export const DOC_MUTED_ON_TINT = '#4A4F6E'
export const DOC_RULE = '#E3E5F3'

export const TEXT_CONTRAST = 4.5
export const ACCENT_CONTRAST = 3
/** OKLCH lightness step when deepening: 2% of the 0–1 range. */
const STEP = 0.02

const HEX = /^#([0-9A-Fa-f]{6})$/

export function isHexColour(value: string): boolean {
  return HEX.test(value)
}

type Rgb = [number, number, number]

function toRgb(hex: HexColour): Rgb {
  const m = HEX.exec(hex)
  if (!m?.[1]) throw new TypeError(`Not a #RRGGBB colour: ${hex}`)
  const n = Number.parseInt(m[1], 16)
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff]
}

function toHex([r, g, b]: Rgb): HexColour {
  const byte = (v: number) =>
    Math.round(Math.min(255, Math.max(0, v)))
      .toString(16)
      .padStart(2, '0')
  return `#${byte(r)}${byte(g)}${byte(b)}`.toUpperCase()
}

const toLinear = (c: number): number => {
  const s = c / 255
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}

const fromLinear = (l: number): number => {
  const v = l <= 0.0031308 ? 12.92 * l : 1.055 * l ** (1 / 2.4) - 0.055
  return v * 255
}

/** WCAG 2.x relative luminance. */
export function luminance(hex: HexColour): number {
  const [r, g, b] = toRgb(hex).map(toLinear) as Rgb
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG contrast ratio between two colours, 1 to 21. */
export function contrastRatio(a: HexColour, b: HexColour): number {
  const la = luminance(a)
  const lb = luminance(b)
  const [hi, lo] = la > lb ? [la, lb] : [lb, la]
  return (hi + 0.05) / (lo + 0.05)
}

type Oklch = { l: number; c: number; h: number }

// Björn Ottosson's OKLab matrices (linear sRGB ↔ OKLab).
function toOklch(hex: HexColour): Oklch {
  const [r, g, b] = toRgb(hex).map(toLinear) as Rgb
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return { l: L, c: Math.hypot(A, B), h: Math.atan2(B, A) }
}

function fromOklch({ l: L, c, h }: Oklch): HexColour {
  const A = c * Math.cos(h)
  const B = c * Math.sin(h)
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3
  const r = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s
  const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s
  const b = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
  // Out-of-gamut channels are clipped; at L = 0 every hue is black, so deepening always ends.
  return toHex([fromLinear(Math.max(0, r)), fromLinear(Math.max(0, g)), fromLinear(Math.max(0, b))])
}

/** Deepened in 2% OKLCH lightness steps until `passes`; black is the floor and always passes. */
function deepenWhile(hex: HexColour, passes: (c: HexColour) => boolean): HexColour {
  const start = hex.toUpperCase()
  if (passes(start)) return start
  const lch = toOklch(start)
  for (let l = lch.l - STEP; l > 0; l -= STEP) {
    const next = fromOklch({ ...lch, l })
    if (passes(next)) return next
  }
  return '#000000'
}

/**
 * The colour deepened in 2% lightness steps until white on it (or it on white: the same ratio)
 * reaches `ratio`. Black is the floor and always passes.
 */
export function deepenUntil(hex: HexColour, ratio: number): HexColour {
  return deepenWhile(hex, (c) => contrastRatio(c, BRAND_WHITE) >= ratio)
}

/** `hex` mixed with white in sRGB: `share` of the colour (0.06 = a 6% tint). */
export function tint(hex: HexColour, share: number): HexColour {
  return toHex(toRgb(hex).map((c) => 255 + (c - 255) * share) as Rgb)
}

export type BrandColours = {
  /** The colour bands and badges are drawn in (the chosen one, or deepened). */
  primary: HexColour
  /** White or near-black ink: whichever reaches 4.5:1 on `primary`. */
  onPrimary: HexColour
  /** Rules, dots and bars: at least 3:1 on white. Never text (design §1). */
  accent: HexColour
  /** The accent deepened until ≥ 4.5:1 on white and on `tint1`, for any accent-coloured text. */
  accentText: HexColour
  /** The band mixed with white at 6%, 12% and 22%: panels, chips, borders. Text on them is ink. */
  tint1: HexColour
  tint2: HexColour
  tint3: HexColour
  /** A band under 1.3:1 against white (white, cream) gets a hairline along its bottom edge. */
  bandNeedsEdge: boolean
  /** The primary had to be deepened ("We'll use a slightly deeper shade…"). */
  primaryDeepened: boolean
  accentDeepened: boolean
}

/**
 * What a branded output draws with, from the chosen primary and accent. Nothing chosen at all is
 * the default palette (deep neutral band, fixed accent); a primary with no accent takes its
 * accent from the primary. Every pair it returns passes: text on primary ≥ 4.5:1, accent on
 * white ≥ 3:1, accent text ≥ 4.5:1 on white and on tint1.
 */
export function brandColours(primary: HexColour | null, accent: HexColour | null): BrandColours {
  const chosen = (primary ?? DEFAULT_PRIMARY).toUpperCase()
  let used = chosen
  let onPrimary = BRAND_WHITE
  if (contrastRatio(chosen, BRAND_WHITE) < TEXT_CONTRAST) {
    if (contrastRatio(chosen, BRAND_INK) >= TEXT_CONTRAST) onPrimary = BRAND_INK
    else used = deepenUntil(chosen, TEXT_CONTRAST)
  }
  const accentChosen = (accent ?? (primary === null ? DEFAULT_ACCENT : used)).toUpperCase()
  const accentUsed = deepenUntil(accentChosen, ACCENT_CONTRAST)
  const tint1 = tint(used, 0.06)
  const accentText = deepenWhile(
    accentUsed,
    (c) =>
      contrastRatio(c, BRAND_WHITE) >= TEXT_CONTRAST && contrastRatio(c, tint1) >= TEXT_CONTRAST,
  )
  return {
    primary: used,
    onPrimary,
    accent: accentUsed,
    accentText,
    tint1,
    tint2: tint(used, 0.12),
    tint3: tint(used, 0.22),
    bandNeedsEdge: contrastRatio(used, BRAND_WHITE) < 1.3,
    primaryDeepened: used !== chosen,
    // An accent taken from the primary isn't something the person chose to be told about.
    accentDeepened: accent !== null && accentUsed !== accentChosen,
  }
}

/** The note beside the colour fields when the primary was deepened. */
export const DEEPENED_NOTE = "We'll use a slightly deeper shade so text stays readable."
