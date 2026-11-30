import { afterEach, describe, expect, it } from 'vitest'
import { featureTone, readMapColours } from './map-colours'

const root = document.documentElement

afterEach(() => {
  root.removeAttribute('style')
})

describe('map colours', () => {
  it('reads the status and brand tokens from the page, so dark mode follows', () => {
    root.style.setProperty('--status-emerald', '#10b981')
    root.style.setProperty('--status-rose', '#f43f5e')
    root.style.setProperty('--primary', '#5b5ce0')
    root.style.setProperty('--card', '#141833')

    const colours = readMapColours()

    expect(colours.emerald).toBe('#10b981')
    expect(colours.rose).toBe('#f43f5e')
    expect(colours.line).toBe('#5b5ce0')
    expect(colours.dot).toBe('#141833')
  })

  it('reads a token again after it changes', () => {
    root.style.setProperty('--card', '#ffffff')
    expect(readMapColours().dot).toBe('#ffffff')
    root.style.setProperty('--card', '#141833')
    expect(readMapColours().dot).toBe('#141833')
  })
})

describe('a parcel’s colour on the map', () => {
  const parcel = {
    status: 'acquired' as const,
    inProgress: true,
    encumbrance: { blocked: false, encumbered: false },
  }

  it('is rose while an encumbrance blocks sales, even when titled', () => {
    expect(
      featureTone({
        ...parcel,
        status: 'titled',
        encumbrance: { blocked: true, encumbered: true },
      }),
    ).toBe('rose')
  })

  it('is emerald once titled and blue while a stage is under way', () => {
    expect(featureTone({ ...parcel, status: 'titled', inProgress: false })).toBe('emerald')
    expect(featureTone(parcel)).toBe('blue')
  })

  it('is slate when nothing has started, or a mortgage does not block sales', () => {
    expect(
      featureTone({
        ...parcel,
        inProgress: false,
        encumbrance: { blocked: false, encumbered: true },
      }),
    ).toBe('slate')
  })
})
