import { MAP_PAGE_SIZE } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { isFiltered, nextSort, parcelsListInput, rowSearch } from './parcels-list'
import { MAP_PAGE, parcelsMapInput } from './parcels-queries'
import { validateParcelsSearch } from './parcels-search'

const COMPANY = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b'

describe('parcels address', () => {
  it('keeps a chip, a trimmed search, a sort, a page and the Add parcel sheet', () => {
    expect(
      validateParcelsSearch({
        filter: 'titled',
        q: '  Lekki ',
        sort: 'size',
        dir: 'desc',
        page: '2',
        sheet: 'add',
      }),
    ).toEqual({ filter: 'titled', q: 'Lekki', sort: 'size', dir: 'desc', page: 2, sheet: 'add' })
  })

  it('ignores anything a hand-edited link gets wrong, and keeps the defaults bare', () => {
    expect(
      validateParcelsSearch({
        filter: 'stuck',
        q: '  ',
        sort: 'name',
        dir: 'up',
        page: '0',
        pick: 'unit',
      }),
    ).toEqual({
      filter: undefined,
      q: undefined,
      sort: undefined,
      dir: undefined,
      page: undefined,
      sheet: undefined,
      pick: undefined,
    })
  })

  it('keeps ⌘K’s pick for an encumbrance, and sends rows into its sheet', () => {
    const search = validateParcelsSearch({ pick: 'encumbrance' })
    expect(search.pick).toBe('encumbrance')
    expect(rowSearch(search)).toEqual({ sheet: 'encumbrance' })
    expect(rowSearch({})).toEqual({})
  })

  it('asks for all parcels A–Z, 25 a page, in the switcher’s company', () => {
    expect(parcelsListInput({ entity: COMPANY })).toEqual({
      q: undefined,
      filter: 'all',
      sort: 'name',
      dir: 'asc',
      page: 1,
      pageSize: 25,
      entityId: COMPANY,
    })
  })

  it('keeps the Encumbered chip', () => {
    expect(validateParcelsSearch({ filter: 'encumbered' }).filter).toBe('encumbered')
    expect(parcelsListInput({ filter: 'encumbered' }).filter).toBe('encumbered')
  })

  it('keeps the Blocking sales chip', () => {
    expect(validateParcelsSearch({ filter: 'blocked' }).filter).toBe('blocked')
    expect(parcelsListInput({ filter: 'blocked' }).filter).toBe('blocked')
  })

  it('drops a company id that is not one', () => {
    expect(parcelsListInput({ entity: 'lekki' }).entityId).toBeUndefined()
  })

  it('counts a search or a chip as filtered, never the sort', () => {
    expect(isFiltered({ q: 'idu' })).toBe(true)
    expect(isFiltered({ filter: 'archived' })).toBe(true)
    expect(isFiltered({ sort: 'size', dir: 'desc' })).toBe(false)
  })

  it('flips the direction of the sorted column and starts a new one ascending', () => {
    expect(nextSort({}, 'name')).toEqual({ sort: undefined, dir: 'desc', page: undefined })
    expect(nextSort({ sort: 'size' }, 'size')).toEqual({
      sort: 'size',
      dir: 'desc',
      page: undefined,
    })
    expect(nextSort({ sort: 'size', dir: 'desc' }, 'size')).toEqual({
      sort: 'size',
      dir: undefined,
      page: undefined,
    })
    expect(nextSort({ sort: 'size', dir: 'desc' }, 'name')).toEqual({
      sort: undefined,
      dir: undefined,
      page: undefined,
    })
  })
})

describe('the Map view’s address', () => {
  it('keeps the map and the selected parcel, so Back and a shared link land on the same view', () => {
    expect(validateParcelsSearch({ view: 'map', sel: COMPANY, filter: 'titled' })).toMatchObject({
      view: 'map',
      sel: COMPANY,
      filter: 'titled',
    })
  })

  it('drops a selection without the map, and anything that isn’t a parcel id', () => {
    expect(validateParcelsSearch({ sel: COMPANY }).sel).toBeUndefined()
    expect(validateParcelsSearch({ view: 'map', sel: 'plot-22' }).sel).toBeUndefined()
    expect(validateParcelsSearch({ view: 'satellite' }).view).toBeUndefined()
  })

  it('asks the map for the list’s search, chip and company, a whole page, and the viewport', () => {
    const input = parcelsMapInput(
      { q: 'lekki', filter: 'blocked', entity: COMPANY, page: 3, view: 'map' },
      [3.4123456, 6.4123456, 3.8, 6.6],
    )
    expect(input).toEqual({
      q: 'lekki',
      filter: 'blocked',
      entityId: COMPANY,
      page: 1,
      pageSize: 200,
      bbox: [3.41235, 6.41235, 3.8, 6.6],
    })
    expect(parcelsMapInput({}).bbox).toBeUndefined()
  })
})

it('asks for as many map parcels as the server allows', () => {
  expect(MAP_PAGE).toBe(MAP_PAGE_SIZE)
})
