import { describe, expect, it } from 'vitest'
import { createPoller } from './poll'

const times = { every: 5_000, slowerEvery: 60_000, max: 20_000, stopAfter: 600_000 }

describe('reading again while the server works', () => {
  it('polls often at first, slower after a while, and stops at the limit', () => {
    const p = createPoller(times)
    expect(p.pollEvery('a', true, 0)).toBe(5_000)
    expect(p.pollEvery('a', true, 61_000)).toBe(10_000)
    expect(p.pollEvery('a', true, 130_000)).toBe(20_000)
    expect(p.pollEvery('a', true, 600_000)).toBe(false)
  })

  it('starts afresh after it gave up, once restarted', () => {
    const p = createPoller(times)
    p.pollEvery('a', true, 0)
    expect(p.pollEvery('a', true, 700_000)).toBe(false)
    p.restart()
    expect(p.pollEvery('a', true, 700_001)).toBe(5_000)
  })

  it('keeps each read’s clock apart, and forgets one that stopped waiting', () => {
    const p = createPoller(times)
    p.pollEvery('a', true, 0)
    expect(p.pollEvery('b', true, 300_000)).toBe(5_000)
    expect(p.pollEvery('a', false, 300_000)).toBe(false)
    expect(p.pollEvery('a', true, 300_001)).toBe(5_000)
  })
})
