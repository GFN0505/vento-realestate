import { UNIT_LIST_FILTERS, UNIT_LIST_SORTS } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { LIST_FILTERS, LIST_SORTS, validateUnitsSearch } from './units-search'

const UNIT = '01900000-0000-7000-8000-000000000001'

describe('the Units address', () => {
  it('keeps the shared filters and sorts, spelt out for the entry bundle', () => {
    expect([...LIST_FILTERS]).toEqual([...UNIT_LIST_FILTERS])
    expect([...LIST_SORTS]).toEqual([...UNIT_LIST_SORTS])
  })

  it('is bare for the grid', () => {
    expect(validateUnitsSearch({})).toEqual({})
    expect(
      Object.values(validateUnitsSearch({ view: 'grid', sort: 'number' })).filter(Boolean),
    ).toEqual([])
  })

  it('reads the list view with its search, sort and page', () => {
    expect(
      validateUnitsSearch({
        view: 'list',
        q: 'a-1',
        sort: 'price',
        dir: 'desc',
        page: '2',
        status: 'archived',
      }),
    ).toMatchObject({
      view: 'list',
      q: 'a-1',
      sort: 'price',
      dir: 'desc',
      page: 2,
      status: 'archived',
    })
  })

  it("drops what it can't use: unknown values, Archived on the grid, Edit without a unit", () => {
    const read = validateUnitsSearch({
      status: 'archived',
      sort: 'colour',
      type: 'junk',
      unit: 'x',
      sheet: 'edit',
      q: 'a',
    })
    expect(read.status).toBeUndefined()
    expect(read.sort).toBeUndefined()
    expect(read.type).toBeUndefined()
    expect(read.unit).toBeUndefined()
    expect(read.sheet).toBeUndefined()
    expect(read.q).toBeUndefined()
  })

  it('opens the unit sheet and Edit unit', () => {
    expect(validateUnitsSearch({ unit: UNIT, sheet: 'edit' })).toMatchObject({
      unit: UNIT,
      sheet: 'edit',
    })
    expect(validateUnitsSearch({ sheet: 'add' }).sheet).toBe('add')
  })

  it('opens the price sheet over the grid or the list', () => {
    expect(validateUnitsSearch({ sheet: 'price-sheet' }).sheet).toBe('price-sheet')
    expect(validateUnitsSearch({ view: 'list', sheet: 'price-sheet' }).sheet).toBe('price-sheet')
  })
})
