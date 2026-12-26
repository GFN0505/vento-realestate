import { describe, expect, it } from 'vitest'
import { isFiltered, validateJournalsSearch } from './journals-search'

const read = (search: Record<string, unknown>) =>
  JSON.parse(JSON.stringify(validateJournalsSearch(search))) as object

describe('Journals’ address', () => {
  it('keeps what it understands', () => {
    const search = {
      from: '2026-12-01',
      to: '2026-12-25',
      source: 'receipts',
      q: 'RCT-0031',
      sort: 'posted',
      page: 2,
    }
    expect(read(search)).toEqual(search)
  })

  it('drops junk rather than refusing the page', () => {
    expect(
      read({ from: 'yesterday', to: '2026-02-30', source: 'nope', sort: 'up', page: -3, q: '  ' }),
    ).toEqual({})
    expect(read({ source: ['receipts'], q: { a: 1 }, page: 1.5, sort: 'date' })).toEqual({})
  })

  it('ignores a period the wrong way round, and keeps a single day or an open end', () => {
    expect(read({ from: '2026-12-31', to: '2026-01-01' })).toEqual({})
    expect(read({ from: '2026-12-01', to: '2026-12-01' })).toEqual({
      from: '2026-12-01',
      to: '2026-12-01',
    })
    expect(read({ to: '2028-02-29' })).toEqual({ to: '2028-02-29' })
  })

  it('drops a date before 1900, which the books can’t hold', () => {
    expect(read({ from: '1899-12-31', to: '2026-12-01' })).toEqual({ to: '2026-12-01' })
    expect(read({ from: '0202-12-01' })).toEqual({})
  })

  it('reads a bare number as a search', () => {
    expect(read({ q: 214 })).toEqual({ q: '214' })
  })

  it('counts a period, a source or a search as a filter, not the order or the page', () => {
    expect(isFiltered({ sort: 'posted', page: 3 })).toBe(false)
    expect(isFiltered({ to: '2026-12-01' })).toBe(true)
    expect(isFiltered({ q: 'x' })).toBe(true)
  })

  it('keeps the drafts chips and the journal sheet, and drops anything else there', () => {
    const draft = '0193f6a0-0000-7000-8000-000000000001'
    expect(read({ drafts: 'sent', journal: draft })).toEqual({ drafts: 'sent', journal: draft })
    expect(read({ drafts: 'draft', journal: 'new' })).toEqual({ drafts: 'draft', journal: 'new' })
    expect(read({ drafts: 'posted', journal: 'JE-0231' })).toEqual({})
  })
})
