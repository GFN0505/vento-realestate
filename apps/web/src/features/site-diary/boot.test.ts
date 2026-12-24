import { ORPCError } from '@orpc/client'
import { QueryClient } from '@tanstack/react-query'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { meQuery } from '@/features/account/api'
import { deviceUser, markDeviceUser } from '@/lib/site-diary-device'
import { bootSiteDiary } from './boot'
import { loadSnapshot, saveSnapshot } from './offline/session-snapshot'
import { freshPhone } from './outbox/outbox.test-helpers'

// Members without the diary: nothing but the cleanup may load.
vi.mock('./runtime', () => ({ startRuntime: vi.fn(), stopRuntime: vi.fn() }))

beforeEach(async () => {
  await freshPhone()
  markDeviceUser(null)
})

const LATER = '2099-01-01T00:00:00.000Z'

async function failMe(queryClient: QueryClient, error: Error) {
  await queryClient
    .fetchQuery({ ...meQuery(), queryFn: () => Promise.reject(error), retry: false })
    .catch(() => {})
}

describe('site diary boot', () => {
  it.each([
    ['401', new ORPCError('UNAUTHORIZED', { status: 401 })],
    ['403', new ORPCError('FORBIDDEN', { status: 403 })],
  ])('deletes the offline start when me answers %s', async (_, error) => {
    await saveSnapshot(testMe('owner'), LATER)
    const queryClient = new QueryClient()
    bootSiteDiary(queryClient)

    await failMe(queryClient, error)

    await vi.waitFor(async () => expect(await loadSnapshot()).toBeUndefined())
    expect(deviceUser()).toBeNull()
  })

  it('keeps the offline start when me only failed at the network', async () => {
    await saveSnapshot(testMe('owner'), LATER)
    const queryClient = new QueryClient()
    bootSiteDiary(queryClient)
    await failMe(queryClient, new TypeError('Failed to fetch'))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(await loadSnapshot()).toBeDefined()
  })

  it("deletes A's offline start as soon as B's me arrives, even if B doesn't use the diary", async () => {
    const a = testMe('project_manager')
    await saveSnapshot(a, LATER)
    const b = testMe('sales', { user: { ...a.user, id: '01938000-0000-7000-8000-0000000000b9' } })
    const queryClient = new QueryClient()
    bootSiteDiary(queryClient)

    queryClient.setQueryData(meQuery().queryKey, b)

    await vi.waitFor(async () => expect(await loadSnapshot()).toBeUndefined())
    expect(deviceUser()).toBeNull()
  })

  it('deletes its own offline start when a fresh me no longer saves on site', async () => {
    const pm = testMe('project_manager')
    await saveSnapshot(pm, LATER)
    expect(deviceUser()).toBe(pm.user.id)
    const queryClient = new QueryClient()
    bootSiteDiary(queryClient)

    queryClient.setQueryData(meQuery().queryKey, testMe('viewer', { user: pm.user, features: [] }))

    await vi.waitFor(async () => expect(await loadSnapshot()).toBeUndefined())
    expect(deviceUser()).toBeNull()
  })
})
