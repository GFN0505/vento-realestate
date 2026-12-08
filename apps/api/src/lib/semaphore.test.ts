import { describe, expect, it } from 'vitest'
import { createSemaphore } from './semaphore'

describe('createSemaphore', () => {
  it('refuses past its slots and frees a slot on release, once', () => {
    const s = createSemaphore(2)
    const a = s.tryAcquire()
    const b = s.tryAcquire()
    expect(a).not.toBeNull()
    expect(b).not.toBeNull()
    expect(s.tryAcquire()).toBeNull()
    a?.()
    a?.()
    expect(s.inUse).toBe(1)
    expect(s.tryAcquire()).not.toBeNull()
    expect(s.tryAcquire()).toBeNull()
  })
})
