import { describe, expect, it } from 'vitest'
import { throughOf, validateCloseSearch } from './close-search'

describe('Month locking address', () => {
  it('keeps a month-end and a known sheet, and drops anything else', () => {
    expect(validateCloseSearch({ through: '2026-11-30', sheet: 'lock' })).toEqual({
      through: '2026-11-30',
      sheet: 'lock',
    })
    expect(validateCloseSearch({ through: '2026-11-15', sheet: 'delete' })).toEqual({
      through: undefined,
      sheet: undefined,
    })
  })

  it('uses the picked month when it can be locked, else the first, else the month starting', () => {
    const c = { lockable: ['2026-10-31', '2026-11-30'], firstLockableOn: '2026-11-01' }
    expect(throughOf({ through: '2026-11-30' }, c)).toBe('2026-11-30')
    expect(throughOf({ through: '2026-09-30' }, c)).toBe('2026-10-31')
    expect(throughOf({}, { lockable: [], firstLockableOn: '2027-01-01' })).toBe('2026-12-31')
    expect(throughOf({}, { lockable: [], firstLockableOn: null })).toBeNull()
  })
})
