import { type DBSchema, type IDBPDatabase, openDB } from 'idb'
import type { OutboxEntry, OutboxPhoto, SessionRecord, SetupRecord } from './types'

// The phone's site database (decision 0031). Loaded only by the diary chunks; Home never
// downloads `idb`. One connection per page, reopened if another tab upgrades the schema.

export interface SiteDb extends DBSchema {
  entries: {
    key: string
    value: OutboxEntry
    indexes: { byOwner: [string, string, string]; byUser: string }
  }
  photos: { key: [string, number]; value: OutboxPhoto; indexes: { byEntry: string } }
  setup: { key: [string, string]; value: SetupRecord }
  session: { key: string; value: SessionRecord }
}

export const SITE_DB_NAME = 'vento-site'
const VERSION = 1

let opening: Promise<IDBPDatabase<SiteDb>> | null = null

export function siteDb(): Promise<IDBPDatabase<SiteDb>> {
  opening ??= openDB<SiteDb>(SITE_DB_NAME, VERSION, {
    upgrade(db) {
      const entries = db.createObjectStore('entries', { keyPath: 'clientId' })
      entries.createIndex('byOwner', ['userId', 'organizationId', 'savedAt'])
      entries.createIndex('byUser', 'userId')
      const photos = db.createObjectStore('photos', { keyPath: ['clientId', 'position'] })
      photos.createIndex('byEntry', 'clientId')
      db.createObjectStore('setup', { keyPath: ['userId', 'organizationId'] })
      db.createObjectStore('session', { keyPath: 'key' })
    },
    blocking() {
      // A newer version opened in another tab: let it upgrade, reopen on next use.
      void opening?.then((db) => db.close())
      opening = null
    },
    terminated() {
      opening = null
    },
  }).catch((error: unknown) => {
    opening = null
    throw error
  })
  return opening
}

/** Test helper: close and forget the connection, as a reload would. */
export async function closeSiteDb(): Promise<void> {
  const db = await opening?.catch(() => null)
  db?.close()
  opening = null
}
