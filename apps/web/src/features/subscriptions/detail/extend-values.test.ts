import { describe, expect, it } from 'vitest'
import { extendDateProblem, extendWindow } from './extend-values'

const s = {
  subscribedOn: '2026-12-07',
  offer: { validUntil: '2026-12-14', firstUntil: '2026-12-14', extension: null },
  plan: { depositAmount: '25500000.00', months: 24, firstInstalmentOn: '2027-01-14' },
}

describe('extend offer window', () => {
  it('allows up to one offer period after the current date', () => {
    expect(extendWindow(s)).toMatchObject({ min: '2026-12-15', max: '2026-12-21', period: 7 })
  })

  it('stops the day before the first instalment', () => {
    const w = extendWindow({ ...s, plan: { ...s.plan, firstInstalmentOn: '2026-12-18' } })
    expect(w.max).toBe('2026-12-17')
  })

  it('says why a date is refused, inline', () => {
    const w = extendWindow(s)
    expect(extendDateProblem('2026-12-14', w, '2027-01-14')).toBe(
      'Pick a date after the current offer date.',
    )
    expect(extendDateProblem('2026-12-30', w, '2027-01-14')).toBe('Extend by up to 7 days.')
    expect(extendDateProblem('2027-01-14', w, '2027-01-14')).toMatch(/first instalment is due/)
    expect(extendDateProblem('2026-12-21', w, '2027-01-14')).toBeNull()
  })
})
