import { MATERIAL_GROUPS } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { RATES_GROUPS, validateRatesSearch } from './rates-search'

const ID = '0193a000-0000-7000-8000-000000000001'

describe('the Material rates address', () => {
  it('lists the same groups as the shared catalog, in order', () => {
    expect([...RATES_GROUPS]).toEqual([...MATERIAL_GROUPS])
  })

  it('keeps a group, the search, the page and a material; drops what it does not know', () => {
    expect(
      validateRatesSearch({
        group: 'steel',
        q: ' rebar ',
        page: '2',
        material: ID,
        sheet: 'quote',
      }),
    ).toEqual({ group: 'steel', q: 'rebar', page: 2, material: ID, sheet: 'quote' })
    expect(validateRatesSearch({ group: 'gold', material: 'x', sheet: 'new' })).toEqual({})
  })

  it('shows archived materials instead of a group', () => {
    expect(validateRatesSearch({ archived: 'true', group: 'steel' })).toEqual({ archived: true })
  })
})
