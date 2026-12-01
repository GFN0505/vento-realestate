import { IDBFactory } from 'fake-indexeddb'
import 'fake-indexeddb/auto'
import type { PreparedPhoto } from '../photos/prepare'
import { closeSiteDb } from './db'
import type { NewEntry } from './outbox'
import type { Owner } from './types'

/** A fresh, empty phone database, as on a new device. */
export async function freshPhone() {
  await closeSiteDb()
  globalThis.indexedDB = new IDBFactory()
}

export const HALIMA: Owner = {
  userId: '01938000-0000-7000-8000-0000000000a1',
  organizationId: '01938000-0000-7000-8000-0000000000f1',
}
export const KUNLE: Owner = { ...HALIMA, userId: '01938000-0000-7000-8000-0000000000a2' }

export const PROJECT_ID = '01938000-0000-7000-8000-0000000000b1'

let n = 0
export function newEntry(owner: Owner, overrides: Partial<NewEntry> = {}): NewEntry {
  n++
  return {
    ...owner,
    clientId: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    savedAt: new Date(Date.UTC(2026, 10, 30, 7, n)).toISOString(),
    payload: {
      projectId: PROJECT_ID,
      areaId: null,
      entryOn: '2026-11-30',
      workDone: `Concrete pour ${n}`,
      phraseKeys: ['concrete_pour'],
      workers: 42,
      delay: null,
      location: null,
      issue: null,
    },
    label: { projectName: 'Victoria Gardens Phase 2', areaName: 'Block C' },
    waited: false,
    ...overrides,
  }
}

export function photo(bytes = 400): PreparedPhoto {
  return {
    full: new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' }),
    thumb: new Blob([new Uint8Array(25)], { type: 'image/jpeg' }),
    width: 1600,
    height: 1200,
    takenAt: '2026-11-30T07:00:00.000Z',
    timeSource: 'device',
    location: null,
    locationSource: 'none',
  }
}
