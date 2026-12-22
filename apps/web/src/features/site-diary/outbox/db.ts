import { type DBSchema, type IDBPDatabase, openDB } from 'idb'
import { notify } from '@/lib/notify'
import type {
  GoodsSetupRecord,
  OutboxEntry,
  OutboxPhoto,
  SessionRecord,
  SetupRecord,
} from './types'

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
  goodsSetup: { key: [string, string]; value: GoodsSetupRecord }
}

export const SITE_DB_NAME = 'vento-site'
/** 1: the diary (slice 2). 2: deliveries join the outbox (`kind`) with their own setup (slice 4). */
export const SITE_DB_VERSION = 2

let opening: Promise<IDBPDatabase<SiteDb>> | null = null
let askedToReload = false

/** Once per page: the phone's site data moved to a newer version in another tab. */
function askToReload() {
  if (askedToReload) return
  askedToReload = true
  notify((toast) =>
    toast('Vento Real Estate was updated in another tab. Reload to keep saving on this phone.', {
      duration: Number.POSITIVE_INFINITY,
      action: { label: 'Reload', onClick: () => window.location.reload() },
    }),
  )
}

export function siteDb(): Promise<IDBPDatabase<SiteDb>> {
  opening ??= openDB<SiteDb>(SITE_DB_NAME, SITE_DB_VERSION, {
    async upgrade(db, oldVersion, _newVersion, tx) {
      if (oldVersion < 1) {
        const entries = db.createObjectStore('entries', { keyPath: 'clientId' })
        entries.createIndex('byOwner', ['userId', 'organizationId', 'savedAt'])
        entries.createIndex('byUser', 'userId')
        const photos = db.createObjectStore('photos', { keyPath: ['clientId', 'position'] })
        photos.createIndex('byEntry', 'clientId')
        db.createObjectStore('setup', { keyPath: ['userId', 'organizationId'] })
        db.createObjectStore('session', { keyPath: 'key' })
      }
      if (oldVersion < 2) {
        db.createObjectStore('goodsSetup', { keyPath: ['userId', 'organizationId'] })
        // Entries queued before deliveries existed are diary entries: they keep syncing as such.
        let cursor = await tx.objectStore('entries').openCursor()
        while (cursor) {
          const entry = cursor.value as OutboxEntry | Omit<OutboxEntry, 'kind'>
          if (!('kind' in entry)) await cursor.update({ ...entry, kind: 'diary' } as OutboxEntry)
          cursor = await cursor.continue()
        }
      }
    },
    blocking() {
      // A newer version opened in another tab: let it upgrade. This tab's code is older than the
      // database is about to be, so it asks to reload rather than reopen it.
      void opening?.then((db) => db.close())
      opening = null
      askToReload()
    },
    terminated() {
      opening = null
    },
  }).catch((error: unknown) => {
    opening = null
    // Another tab already upgraded the database past this code: only a reload can open it.
    if (error instanceof DOMException && error.name === 'VersionError') askToReload()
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
