import { describe, expect, it } from 'vitest'
import { addressKey, createRateLimiter } from './rate-limit'

describe('addressKey', () => {
  it('keeps IPv4 as is and folds IPv4-mapped IPv6 into it', () => {
    expect(addressKey('102.89.4.17')).toBe('102.89.4.17')
    expect(addressKey('::ffff:102.89.4.17')).toBe('102.89.4.17')
    expect(addressKey(null)).toBe('unknown')
  })

  it('counts IPv6 by its /64, however it is written', () => {
    expect(addressKey('2c0f:f5c0:440:1a2b:9:8:7:6')).toBe('2c0f:f5c0:0440:1a2b::/64')
    expect(addressKey('2C0F:F5C0:440:1A2B::1')).toBe('2c0f:f5c0:0440:1a2b::/64')
    expect(addressKey('[2c0f:f5c0:440:1a2b::ff]')).toBe('2c0f:f5c0:0440:1a2b::/64')
    expect(addressKey('2c0f:f5c0:440:1a2c::1')).not.toBe(addressKey('2c0f:f5c0:440:1a2b::1'))
  })

  it('30 addresses in one /64 share one counter', () => {
    const limiter = createRateLimiter(true)
    const waits = Array.from({ length: 30 }, (_, i) =>
      limiter.hit(`a:submit:ip:${addressKey(`2c0f:f5c0:440:1a2b::${(i + 1).toString(16)}`)}`, 29),
    )
    expect(waits.slice(0, 29).every((w) => w === 0)).toBe(true)
    expect(waits[29]).toBeGreaterThan(0)
    expect(limiter.size).toBe(1)
  })
})
