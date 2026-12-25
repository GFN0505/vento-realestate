import { describe, expect, it } from 'vitest'
import { dateParam } from './search-params'

describe('dateParam', () => {
  it('keeps a real calendar date, a leap day included', () => {
    expect(dateParam('2026-11-27')).toBe('2026-11-27')
    expect(dateParam('2028-02-29')).toBe('2028-02-29')
  })

  it('refuses a date the calendar hasn’t got, rather than rolling it on', () => {
    for (const v of [
      '2026-02-30',
      '2026-02-29',
      '2026-04-31',
      '2026-13-01',
      '2026-00-10',
      '0050-01-01',
    ]) {
      expect(dateParam(v)).toBeUndefined()
    }
  })

  it('refuses anything not written as a date', () => {
    for (const v of ['yesterday', '2026-1-1', 20261127, null, ['2026-11-27']]) {
      expect(dateParam(v)).toBeUndefined()
    }
  })
})
