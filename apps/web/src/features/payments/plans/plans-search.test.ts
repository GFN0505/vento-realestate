import { describe, expect, it } from 'vitest'
import { validatePlansSearch } from './plans-search'

const PLAN = '01900000-0000-7000-8000-000000000001'

describe('the Payment plans address', () => {
  it('is the live plans when bare', () => {
    expect(validatePlansSearch({})).toEqual({ status: undefined, plan: undefined })
  })

  it('reads the Retired chip and an open sheet', () => {
    expect(validatePlansSearch({ status: 'retired', plan: PLAN })).toEqual({
      status: 'retired',
      plan: PLAN,
    })
    expect(validatePlansSearch({ plan: 'new' }).plan).toBe('new')
  })

  it("drops what it can't use", () => {
    expect(validatePlansSearch({ status: 'live', plan: '24-months' })).toEqual({
      status: undefined,
      plan: undefined,
    })
  })
})
