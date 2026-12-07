import { ORPCError } from '@orpc/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deviceUser, markDeviceUser } from '@/lib/site-diary-device'
import { freshPhone, HALIMA } from '../outbox/outbox.test-helpers'
import { setupFromServerOrPhone } from './load-setup'
import { saveSetup } from './setup-cache'

beforeEach(async () => {
  await freshPhone()
  markDeviceUser(null)
})

describe('site form setup on the phone', () => {
  it('marks whose setup this phone keeps, so sign-out and others clear it', async () => {
    await saveSetup(HALIMA, { projects: [], phrases: [] } as never)
    expect(deviceUser()).toBe(HALIMA.userId)
  })

  it.each([401, 403, 404])(
    'forgets what the phone kept when the setup answers %i',
    async (status) => {
      const forget = vi.fn(async () => {})
      const error = new ORPCError('X', { status })
      await expect(
        setupFromServerOrPhone(HALIMA, {
          fetch: () => Promise.reject(error),
          cached: async () => ({ kept: true }),
          save: async () => {},
          forget,
        }),
      ).rejects.toBe(error)
      expect(forget).toHaveBeenCalledWith(HALIMA)
    },
  )
})
