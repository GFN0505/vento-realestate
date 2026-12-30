import { describe, expect, it } from 'vitest'
import { POLL_FOR_MS, POLL_MS, pollEvery, restartPolling } from './taxes-queries'

describe('reading again while credit notes are being sent', () => {
  it('polls every 3 seconds at first, slower after a while, and stops after 2 minutes', () => {
    restartPolling()
    const t0 = 1_000_000
    expect(pollEvery('m', true, t0)).toBe(POLL_MS)
    expect(pollEvery('m', true, t0 + 25_000)).toBe(6_000)
    expect(pollEvery('m', true, t0 + 45_000)).toBe(12_000)
    expect(pollEvery('m', true, t0 + 70_000)).toBe(15_000)
    expect(pollEvery('m', true, t0 + POLL_FOR_MS)).toBe(false)
  })

  it('stops once nothing is sending, and starts afresh next time', () => {
    restartPolling()
    expect(pollEvery('n', true, 0)).toBe(POLL_MS)
    expect(pollEvery('n', false, 200_000)).toBe(false)
    expect(pollEvery('n', true, 300_000)).toBe(POLL_MS)
  })

  it('starts afresh when emails are queued again, even after it gave up', () => {
    restartPolling()
    pollEvery('o', true, 0)
    expect(pollEvery('o', true, POLL_FOR_MS + 1)).toBe(false)
    restartPolling()
    expect(pollEvery('o', true, POLL_FOR_MS + 2)).toBe(POLL_MS)
  })
})
