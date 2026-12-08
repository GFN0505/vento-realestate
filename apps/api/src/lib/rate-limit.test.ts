import { describe, expect, it } from 'vitest'
import { createRateLimiter } from './rate-limit'

describe('createRateLimiter', () => {
  it('limits a key past its max within the window', () => {
    const limiter = createRateLimiter(true)
    for (let i = 0; i < 5; i += 1) expect(limiter.hit('k', 5)).toBe(0)
    expect(limiter.hit('k', 5)).toBeGreaterThan(0)
  })

  it('keeps at most its cap of keys, evicting the oldest first', () => {
    const limiter = createRateLimiter(true, 3)
    for (const k of ['a', 'b', 'c', 'd']) limiter.hit(k, 1)
    expect(limiter.size).toBe(3)
    // "a" went first: it starts a fresh window; "d" is still counted.
    expect(limiter.hit('a', 1)).toBe(0)
    expect(limiter.hit('d', 1)).toBeGreaterThan(0)
  })
})
