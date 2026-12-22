import { describe, expect, it } from 'vitest'
import { bannerText } from './banner-words'

const PARCEL = '0193a000-0000-7000-8000-000000000009'

describe("a project's banners", () => {
  it('names a blocking claim on a parcel the viewer can see, in rose', () => {
    expect(
      bannerText({
        kind: 'blocked',
        parcelId: PARCEL,
        parcelName: 'Plot 22, Folu Ayo',
        encumbranceType: 'court_order',
        reference: 'FHC/1',
      }),
    ).toEqual({
      tone: 'rose',
      text: "Court order on Plot 22, Folu Ayo · new sales on this project's units are blocked until it's cleared. Building work isn't affected.",
    })
  })

  it("never names a parcel in a company the viewer can't see", () => {
    const { text } = bannerText({
      kind: 'blocked',
      parcelId: null,
      parcelName: null,
      encumbranceType: 'caveat',
      reference: null,
    })
    expect(text).toBe(
      "A caveat on a parcel in a company you can't see blocks new sales on this project's units. Building work isn't affected.",
    )
  })

  it('shows a mortgage in amber without naming the lender', () => {
    expect(
      bannerText({
        kind: 'encumbered',
        parcelId: PARCEL,
        parcelName: 'Plot 22',
        encumbranceType: 'mortgage',
      }),
    ).toEqual({
      tone: 'amber',
      text: "Plot 22 is mortgaged · sales aren't blocked",
    })
  })
})
