import { openDB } from 'idb'
import { beforeEach, describe, expect, it } from 'vitest'
import { SITE_DB_NAME, siteDb } from './db'
import { listEntries } from './outbox'
import { freshPhone, HALIMA, newEntry } from './outbox.test-helpers'

beforeEach(freshPhone)

/** The phone as slice 2 left it: version 1, entries without a kind. */
async function versionOnePhone() {
  const db = await openDB(SITE_DB_NAME, 1, {
    upgrade(v1) {
      const entries = v1.createObjectStore('entries', { keyPath: 'clientId' })
      entries.createIndex('byOwner', ['userId', 'organizationId', 'savedAt'])
      entries.createIndex('byUser', 'userId')
      const photos = v1.createObjectStore('photos', { keyPath: ['clientId', 'position'] })
      photos.createIndex('byEntry', 'clientId')
      v1.createObjectStore('setup', { keyPath: ['userId', 'organizationId'] })
      v1.createObjectStore('session', { keyPath: 'key' })
    },
  })
  const { kind: _kind, ...old } = newEntry(HALIMA)
  await db.put('entries', {
    ...old,
    photoCount: 0,
    bytes: 0,
    status: 'waiting',
    attempts: 0,
    nextAttemptAt: null,
    refusal: null,
  })
  db.close()
  return old.clientId
}

describe('site database upgrade', () => {
  it('keeps entries queued before deliveries existed, as diary entries', async () => {
    const clientId = await versionOnePhone()
    const [kept] = await listEntries(HALIMA)
    expect(kept).toMatchObject({ clientId, kind: 'diary', status: 'waiting' })
    expect(kept?.kind === 'diary' && kept.payload.workDone).toMatch(/^Concrete pour/)
  })

  it('adds the receive form’s own setup store', async () => {
    await versionOnePhone()
    const db = await siteDb()
    expect([...db.objectStoreNames]).toContain('goodsSetup')
  })
})
