import { describe, expect, it } from 'vitest'
import { validatePriceListsSearch } from './price-lists-search'

const LIST = '01900000-0000-7000-8000-000000000001'

describe('the Price lists address', () => {
  it('opens a list, a blank draft or Schedule next phase', () => {
    expect(validatePriceListsSearch({ list: LIST })).toEqual({ list: LIST, sheet: undefined })
    expect(validatePriceListsSearch({ sheet: 'new' }).sheet).toBe('new')
    expect(validatePriceListsSearch({ sheet: 'next' }).sheet).toBe('next')
  })

  it('drops unknown values, and a sheet beside a list', () => {
    expect(validatePriceListsSearch({ list: 'junk', sheet: 'edit' })).toEqual({
      list: undefined,
      sheet: undefined,
    })
    expect(validatePriceListsSearch({ list: LIST, sheet: 'new' }).sheet).toBeUndefined()
  })
})
