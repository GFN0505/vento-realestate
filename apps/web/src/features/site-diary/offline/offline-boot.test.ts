import { ORPCError } from '@orpc/client'
import { QueryClient } from '@tanstack/react-query'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it } from 'vitest'
import { meQuery } from '@/features/account/api'
import {
  deviceUser,
  endsSession,
  markDeviceUser,
  OfflineSignInNeeded,
  startsOffline,
} from '@/lib/site-diary-device'
import { listEntries, saveEntry } from '../outbox/outbox'
import { freshPhone, HALIMA, newEntry } from '../outbox/outbox.test-helpers'
import { cachedSetup, forgetOfflineStart, forgetOtherPeople, saveSetup } from '../setup/setup-cache'
import { offlineMe } from './offline-boot'
import { loadSnapshot, saveSnapshot } from './session-snapshot'

beforeEach(async () => {
  await freshPhone()
  markDeviceUser(null)
})

const offline = new TypeError('Failed to fetch')
const NOW = Date.parse('2026-11-30T08:00:00Z')
const LATER = '2026-12-07T08:00:00.000Z'
const setup = { projects: [], phrases: [] } as unknown as Parameters<typeof saveSetup>[1]

describe('offline start', () => {
  it('opens only the diary form when the network is down', () => {
    expect(startsOffline(offline, '/diary/new')).toBe(true)
    expect(startsOffline(offline, '/diary/new/')).toBe(true)
    expect(startsOffline(offline, '/')).toBe(false)
    expect(startsOffline(offline, '/projects')).toBe(false)
  })

  it('never uses the snapshot after a 401 or any answer from the server', () => {
    expect(startsOffline(new ORPCError('UNAUTHORIZED', { status: 401 }), '/diary/new')).toBe(false)
    expect(startsOffline(new ORPCError('INTERNAL_SERVER_ERROR'), '/diary/new')).toBe(false)
  })

  it('stands in for me with the last session, scrubbed and marked stale', async () => {
    const me = testMe('owner')
    await saveSnapshot(me, LATER)
    const queryClient = new QueryClient()
    const last = await offlineMe(queryClient, NOW)
    expect(last?.user).toMatchObject({ id: me.user.id, name: me.user.name, email: '' })
    expect(last?.plan).toBeNull()
    expect(queryClient.getQueryState(meQuery().queryKey)?.dataUpdatedAt).toBe(0)
  })

  it('has nothing to stand in with before the first online visit', async () => {
    expect(await offlineMe(new QueryClient(), NOW)).toBeNull()
  })

  it('refuses after the session expired, deletes the snapshot and asks to sign in', async () => {
    const me = testMe('owner')
    await saveSnapshot(me, '2026-11-30T07:59:59.000Z')
    await expect(offlineMe(new QueryClient(), NOW)).rejects.toBeInstanceOf(OfflineSignInNeeded)
    expect(await loadSnapshot()).toBeUndefined()
    expect(deviceUser()).toBeNull()
  })

  it('refuses a snapshot the phone no longer says is whose (both keys must agree)', async () => {
    await saveSnapshot(testMe('owner'), LATER)
    markDeviceUser(null)
    await expect(offlineMe(new QueryClient(), NOW)).rejects.toBeInstanceOf(OfflineSignInNeeded)
  })
})

describe('forgetting the offline start', () => {
  it('ends with any 401 or 403', () => {
    expect(endsSession(new ORPCError('UNAUTHORIZED', { status: 401 }))).toBe(true)
    expect(endsSession(new ORPCError('FORBIDDEN', { status: 403 }))).toBe(true)
    expect(endsSession(new ORPCError('INTERNAL_SERVER_ERROR', { status: 500 }))).toBe(false)
    expect(endsSession(offline)).toBe(false)
  })

  it('deletes the snapshot and every setup, never the queued entries', async () => {
    await saveSnapshot(testMe('owner'), LATER)
    await saveSetup(HALIMA, setup)
    await saveEntry(newEntry(HALIMA), [])
    await forgetOfflineStart()
    expect(await loadSnapshot()).toBeUndefined()
    expect(await cachedSetup(HALIMA)).toBeNull()
    expect(deviceUser()).toBeNull()
    expect(await listEntries(HALIMA)).toHaveLength(1)
  })

  it("deletes someone else's snapshot and setup when another person signs in", async () => {
    const a = testMe('owner')
    await saveSnapshot(a, LATER)
    await saveSetup({ ...HALIMA, userId: a.user.id }, setup)
    await saveSetup(HALIMA, setup)

    await forgetOtherPeople(HALIMA.userId)

    expect(await loadSnapshot()).toBeUndefined()
    expect(await cachedSetup({ ...HALIMA, userId: a.user.id })).toBeNull()
    expect(await cachedSetup(HALIMA)).not.toBeNull()
    expect(deviceUser()).toBeNull()
  })

  it('keeps the snapshot of the person signed in', async () => {
    const me = testMe('owner')
    await saveSnapshot(me, LATER)
    await forgetOtherPeople(me.user.id)
    expect(await loadSnapshot()).toBeDefined()
    expect(deviceUser()).toBe(me.user.id)
  })
})
