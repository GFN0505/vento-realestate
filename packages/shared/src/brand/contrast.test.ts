import { describe, expect, it } from 'vitest'
import {
  ACCENT_CONTRAST,
  BRAND_INK,
  BRAND_WHITE,
  brandColours,
  contrastRatio,
  DEFAULT_ACCENT,
  DEFAULT_PRIMARY,
  deepenUntil,
  TEXT_CONTRAST,
  tint,
} from './contrast'

const hex = (r: number, g: number, b: number) =>
  `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`.toUpperCase()

/** Every channel from 0 to 255 in steps of 4, plus 255 itself (the edges). */
const CHANNEL = [...Array.from({ length: 64 }, (_, i) => i * 4), 255]

describe('contrastRatio', () => {
  it('matches the WCAG reference values', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5)
    expect(contrastRatio('#FFFFFF', '#FFFFFF')).toBeCloseTo(1, 5)
    expect(contrastRatio('#5B5CE0', '#FFFFFF')).toBeCloseTo(5.2, 1)
  })
})

describe('brandColours', () => {
  it('keeps white text on a deep green', () => {
    expect(brandColours('#14532D', null)).toMatchObject({
      primary: '#14532D',
      onPrimary: BRAND_WHITE,
      primaryDeepened: false,
    })
  })

  it('uses ink text on a light colour that ink reads on', () => {
    expect(brandColours('#FACC15', null)).toMatchObject({
      primary: '#FACC15',
      onPrimary: BRAND_INK,
      primaryDeepened: false,
    })
  })

  it('deepens a mid-tone where neither white nor ink reaches 4.5:1', () => {
    const mid = '#7A7A7A'
    expect(contrastRatio(mid, BRAND_WHITE)).toBeLessThan(TEXT_CONTRAST)
    expect(contrastRatio(mid, BRAND_INK)).toBeLessThan(TEXT_CONTRAST)
    const out = brandColours(mid, null)
    expect(out.primaryDeepened).toBe(true)
    expect(out.onPrimary).toBe(BRAND_WHITE)
    expect(contrastRatio(out.primary, BRAND_WHITE)).toBeGreaterThanOrEqual(TEXT_CONTRAST)
  })

  it('handles pure black and pure white', () => {
    expect(brandColours('#000000', null)).toMatchObject({ onPrimary: BRAND_WHITE })
    expect(brandColours('#FFFFFF', null)).toMatchObject({
      primary: '#FFFFFF',
      onPrimary: BRAND_INK,
    })
    expect(contrastRatio(brandColours('#FFFFFF', null).accent, BRAND_WHITE)).toBeGreaterThanOrEqual(
      ACCENT_CONTRAST,
    )
  })

  it('uses the deep neutral band and the fixed accent when nothing is chosen', () => {
    expect(brandColours(null, null)).toMatchObject({
      primary: DEFAULT_PRIMARY,
      onPrimary: BRAND_WHITE,
      accent: DEFAULT_ACCENT,
    })
  })

  it('follows the design’s brand checks', () => {
    // #2E9E6B: white 3.5:1, ink 5.2:1 → ink band text.
    expect(brandColours('#2E9E6B', null)).toMatchObject({
      onPrimary: BRAND_INK,
      primaryDeepened: false,
    })
    // #777777: neither passes → deepened band.
    expect(brandColours('#777777', null).primaryDeepened).toBe(true)
    // #FFD400: ink text, a deepened accent, and an edge on the near-white band.
    const yellow = brandColours('#FFD400', null)
    expect(yellow.onPrimary).toBe(BRAND_INK)
    expect(yellow.accent).not.toBe('#FFD400')
    expect(brandColours('#FFFFFF', null).bandNeedsEdge).toBe(true)
  })

  it('mixes tints with white at 6%, 12% and 22%', () => {
    expect(tint('#000000', 0.22)).toBe('#C7C7C7')
    expect(brandColours('#14532D', null).tint1).toBe(tint('#14532D', 0.06))
  })

  it('deepens a pale accent to 3:1 on white and says so', () => {
    const out = brandColours('#14532D', '#FDE68A')
    expect(out.accentDeepened).toBe(true)
    expect(contrastRatio(out.accent, BRAND_WHITE)).toBeGreaterThanOrEqual(ACCENT_CONTRAST)
  })

  it('reads lower-case input and answers in upper case', () => {
    expect(brandColours('#14532d', '#b45309').primary).toBe('#14532D')
    expect(deepenUntil('#ffffff', 3)).toMatch(/^#[0-9A-F]{6}$/)
  })

  it('passes every pair over the sampled 24-bit range', () => {
    let deepened = 0
    for (const r of CHANNEL) {
      for (const g of CHANNEL) {
        for (const b of CHANNEL) {
          const colour = hex(r, g, b)
          const out = brandColours(colour, colour)
          if (contrastRatio(out.primary, out.onPrimary) < TEXT_CONTRAST) {
            throw new Error(`${colour}: text on ${out.primary} below 4.5:1`)
          }
          if (contrastRatio(out.accent, BRAND_WHITE) < ACCENT_CONTRAST) {
            throw new Error(`${colour}: accent ${out.accent} below 3:1`)
          }
          if (
            contrastRatio(out.accentText, BRAND_WHITE) < TEXT_CONTRAST ||
            contrastRatio(out.accentText, out.tint1) < TEXT_CONTRAST
          ) {
            throw new Error(`${colour}: accent text ${out.accentText} below 4.5:1`)
          }
          if (out.primaryDeepened) deepened += 1
        }
      }
    }
    // Some mid-tones need it; most colours don't.
    expect(deepened).toBeGreaterThan(0)
    expect(deepened).toBeLessThan(CHANNEL.length ** 3 / 2)
    // 274,625 colours, each resolved in full: about 10 seconds.
  }, 60_000)
})
