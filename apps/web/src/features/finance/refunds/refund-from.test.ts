import { describe, expect, it } from 'vitest'
import { refundFrom } from './refund-from'

describe('refundFrom', () => {
  it('takes the Lagos day it was recorded when that is later than the day it took effect', () => {
    // 23:30 UTC on 19 Dec is 00:30 on 20 Dec in Lagos.
    expect(refundFrom('2026-12-10', '2026-12-19T23:30:00.000Z')).toBe('2026-12-20')
  })

  it('keeps the day it took effect when that is later', () => {
    expect(refundFrom('2026-12-22', '2026-12-20T09:00:00.000Z')).toBe('2026-12-22')
  })
})
