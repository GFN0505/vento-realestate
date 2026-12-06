import { describe, expect, it } from 'vitest'
import { validateVendorsSearch } from './vendors-search'

const ID = '0193a000-0000-7000-8000-000000000001'

describe('the vendors address', () => {
  it("keeps the list's filters, search and page", () => {
    expect(
      validateVendorsSearch({ q: ' bua ', role: 'contractor', registration: 'expired', page: '3' }),
    ).toEqual({ q: 'bua', role: 'contractor', registration: 'expired', page: 3 })
  })

  it('keeps the sheets and the dialog a vendor page opens', () => {
    expect(validateVendorsSearch({ sheet: 'registration', renew: ID, remove: ID })).toEqual({
      sheet: 'registration',
      renew: ID,
      remove: ID,
    })
    expect(validateVendorsSearch({ sheet: 'new' })).toEqual({ sheet: 'new' })
    expect(validateVendorsSearch({ archived: 'true' })).toEqual({ archived: true })
  })

  it('drops what it does not know, never failing on a hand-edited link', () => {
    expect(
      validateVendorsSearch({
        role: 'buyer',
        registration: 'soon',
        sheet: 'delete',
        renew: 'x',
        page: '1',
      }),
    ).toEqual({})
  })

  it('keeps archived only when it is true, and drops a false or odd one', () => {
    expect(validateVendorsSearch({ archived: true })).toEqual({ archived: true })
    expect(validateVendorsSearch({ archived: 'false' })).toEqual({})
    expect(validateVendorsSearch({ archived: '1' })).toEqual({})
  })

  it('drops a page that is not a positive whole number, and an id that is not one', () => {
    expect(validateVendorsSearch({ page: '0' })).toEqual({})
    expect(validateVendorsSearch({ page: '-2' })).toEqual({})
    expect(validateVendorsSearch({ page: 'abc' })).toEqual({})
    expect(validateVendorsSearch({ remove: 'not-an-id', renew: 42 })).toEqual({})
  })

  it('drops an empty search and cuts one that is far too long', () => {
    expect(validateVendorsSearch({ q: '   ' })).toEqual({})
    expect((validateVendorsSearch({ q: 'x'.repeat(500) }).q ?? '').length).toBeLessThanOrEqual(120)
  })

  it('never throws on values of the wrong type', () => {
    expect(() =>
      validateVendorsSearch({ q: { a: 1 }, role: ['vendor'], sheet: null, page: {}, archived: [] }),
    ).not.toThrow()
  })
})
