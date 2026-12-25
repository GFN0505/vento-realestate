import { describe, expect, it } from 'vitest'
import { parseSubscriptionRef, subscriptionRef } from './catalog'

describe('parseSubscriptionRef', () => {
  it('reads the ways people write a sale reference', () => {
    for (const q of ['SUB-0044', 'sub-44', 'sub 44', 'SUB44', 'Sub #44', ' 44 ', '0044']) {
      expect(parseSubscriptionRef(q), q).toBe(44)
    }
    expect(parseSubscriptionRef(subscriptionRef(142))).toBe(142)
  })

  it('answers null for anything else', () => {
    for (const q of ['', 'SUB-', 'SUB-0000', '0', 'B-12', 'P-0007', 'SUB-44a', 'Parkview', '-3']) {
      expect(parseSubscriptionRef(q), q).toBeNull()
    }
  })
})
