import { describe, expect, it } from 'vitest'
import { validateBrandingSearch } from './branding-search'

const COMPANY = '01900000-0000-7000-8000-000000000001'

describe('the Branding address', () => {
  it("is the organization's brand when bare", () => {
    expect(validateBrandingSearch({})).toEqual({ company: undefined })
  })

  it("reads a company's own brand", () => {
    expect(validateBrandingSearch({ company: COMPANY })).toEqual({ company: COMPANY })
  })

  it('ignores a company that is not an id', () => {
    expect(validateBrandingSearch({ company: 'parkview' })).toEqual({ company: undefined })
  })
})
