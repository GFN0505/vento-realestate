import { describe, expect, it } from 'vitest'
import { rateRow, usedRow, withdrawnRow } from './fx.fixture'
import { hasRowMenu, rowMenuItems } from './rate-row-menu'

describe('A rate’s ⋯', () => {
  it('corrects or removes a rate nobody used', () => {
    expect(rowMenuItems(rateRow(), true)).toEqual({ correct: true, remove: true, withdraw: false })
  })

  it('only withdraws a used one', () => {
    expect(rowMenuItems(usedRow(), true)).toEqual({ correct: false, remove: false, withdraw: true })
  })

  it('has nothing for a withdrawn rate, or without Accounting edit for every company', () => {
    expect(hasRowMenu(withdrawnRow(), true)).toBe(false)
    expect(hasRowMenu(rateRow(), false)).toBe(false)
    expect(hasRowMenu(usedRow(), false)).toBe(false)
  })
})
