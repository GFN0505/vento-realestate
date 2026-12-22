import { describe, expect, it } from 'vitest'
import { isFiltered, nextSort, projectsListInput, sortDir } from './projects-list-input'
import { validateProjectsSearch } from './projects-search'

describe('the projects list address', () => {
  it('keeps what it understands and drops the rest', () => {
    expect(
      validateProjectsSearch({
        filter: 'behind',
        sort: 'progress',
        page: '2',
        sheet: 'new',
        q: ' vg ',
      }),
    ).toEqual({
      q: 'vg',
      filter: 'behind',
      sort: 'progress',
      dir: undefined,
      page: 2,
      sheet: 'new',
    })
    expect(
      validateProjectsSearch({ filter: 'all', sort: 'size', page: '1', sheet: 'edit' }),
    ).toEqual({
      q: undefined,
      filter: undefined,
      sort: undefined,
      dir: undefined,
      page: undefined,
      sheet: undefined,
    })
  })

  it('keeps a parcel to start from only with New project open', () => {
    const parcel = '0193a000-0000-7000-8000-000000000009'
    expect(validateProjectsSearch({ sheet: 'new', parcel }).parcel).toBe(parcel)
    expect(validateProjectsSearch({ parcel }).parcel).toBeUndefined()
    expect(validateProjectsSearch({ sheet: 'new', parcel: 'P-0009' }).parcel).toBeUndefined()
  })

  it('asks for the natural order of each column, and flips it on request', () => {
    expect(sortDir({})).toBe('desc')
    expect(sortDir({ sort: 'name' })).toBe('asc')
    expect(sortDir({ sort: 'name', dir: 'flip' })).toBe('desc')
    expect(sortDir({ sort: 'progress' })).toBe('desc')
  })

  it('sends 25 a page within the chosen company, all non-archived by default', () => {
    expect(projectsListInput({ entity: '0193a000-0000-7000-8000-000000000001' })).toMatchObject({
      filter: 'all',
      sort: 'updated',
      dir: 'desc',
      page: 1,
      pageSize: 25,
      entityId: '0193a000-0000-7000-8000-000000000001',
    })
    expect(projectsListInput({ entity: 'nope' }).entityId).toBeUndefined()
  })

  it('flips the same column and starts a new one in its natural order', () => {
    expect(nextSort({ sort: 'name' }, 'name')).toEqual({
      sort: 'name',
      dir: 'flip',
      page: undefined,
    })
    expect(nextSort({ sort: 'name', dir: 'flip' }, 'progress')).toEqual({
      sort: 'progress',
      dir: undefined,
      page: undefined,
    })
  })

  it('knows when filters narrow the list', () => {
    expect(isFiltered({})).toBe(false)
    expect(isFiltered({ filter: 'archived' })).toBe(true)
  })
})
