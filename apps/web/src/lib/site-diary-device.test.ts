import { testMe } from '@vento/ui/test/me'
import { describe, expect, it } from 'vitest'
import { markQueued, receivesGoods, startsOffline, usesOutbox } from './site-diary-device'

describe('site parts on this device', () => {
  it('opens the diary and receive forms with no signal, nothing else', () => {
    const offline = new TypeError('Failed to fetch')
    expect(startsOffline(offline, '/goods/new')).toBe(true)
    expect(startsOffline(offline, '/diary/new/')).toBe(true)
    expect(startsOffline(offline, '/purchase-orders/new')).toBe(false)
  })

  it('keeps the outbox for someone whose access ended while something waits on the phone', () => {
    const viewer = testMe('viewer', { features: [] })
    markQueued(null)
    expect(usesOutbox(viewer)).toBe(false)
    expect(receivesGoods(viewer)).toBe(false)
    markQueued(viewer.user.id)
    expect(usesOutbox(viewer)).toBe(true)
    markQueued(null)
  })
})
