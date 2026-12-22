import { DIARY_MAX_WAIT_DAYS } from '@vento/shared'
import type { IDBPTransaction } from 'idb'
import { markQueued } from '@/lib/site-diary-device'
import type { PreparedPhoto } from '../photos/prepare'
import { type SiteDb, siteDb } from './db'
import type {
  DiaryLabel,
  EntryKind,
  EntryPayload,
  GoodsLabel,
  GoodsPayload,
  OutboxEntry,
  OutboxPhoto,
  Owner,
} from './types'

// The outbox (decision 0031): every diary save and delivery (slice 4) lands here first, online or not, and the sync
// engine sends it. Per person: every read is keyed by user and organization. Changes are
// announced to this tab and, through a BroadcastChannel, to the others.

const CHANNEL = 'vento-site-outbox'
/** Where a change was made: this tab, or another tab (through the BroadcastChannel). */
export type ChangeSource = 'here' | 'other'
const listeners = new Set<(from: ChangeSource) => void>()
let channel: BroadcastChannel | null = null

function announce() {
  for (const listener of listeners) listener('here')
  channel?.postMessage('changed')
}

export function onOutboxChange(listener: (from: ChangeSource) => void): () => void {
  if (!channel && typeof BroadcastChannel === 'function') {
    channel = new BroadcastChannel(CHANNEL)
    channel.onmessage = () => {
      for (const l of listeners) l('other')
    }
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

type NewBase = Owner & { clientId: string; savedAt: string; waited: boolean }

export type NewDiaryEntry = NewBase & { kind?: 'diary'; payload: EntryPayload; label: DiaryLabel }
export type NewGoodsEntry = NewBase & { kind: 'goods'; payload: GoodsPayload; label: GoodsLabel }
/** A diary entry (`kind` may be left out) or a delivery. */
export type NewEntry = NewDiaryEntry | NewGoodsEntry

let persistAsked = false

function photoRecords(clientId: string, photos: readonly PreparedPhoto[]): OutboxPhoto[] {
  return photos.map(({ width: _w, height: _h, ...photo }, position) => ({
    ...photo,
    clientId,
    position,
    fileId: null,
    thumbFileId: null,
    status: 'pending',
    abandoned: [],
  }))
}

const isQuotaError = (error: unknown) =>
  error instanceof DOMException && error.name === 'QuotaExceededError'

async function write(entry: OutboxEntry, photos: OutboxPhoto[]) {
  const db = await siteDb()
  const tx = db.transaction(['entries', 'photos'], 'readwrite')
  await Promise.all([
    tx.objectStore('entries').put(entry),
    ...photos.map((p) => tx.objectStore('photos').put(p)),
    tx.done,
  ])
}

/**
 * Saves an entry and its photos in one transaction. A full disk keeps the text and drops the
 * photos (`photosKept: false`), so nothing typed is lost.
 */
function newRecord(input: NewEntry, records: readonly OutboxPhoto[]): OutboxEntry {
  const common = {
    photoCount: records.length,
    bytes: records.reduce((n, p) => n + p.full.size + p.thumb.size, 0),
    status: 'waiting',
    attempts: 0,
    nextAttemptAt: null,
    refusal: null,
  } as const
  return input.kind === 'goods'
    ? { ...input, ...common, kind: 'goods' }
    : { ...input, ...common, kind: 'diary' }
}

function askToPersist(userId: string) {
  // Who has something queued here: boot keeps the runner and chip for them (lib/site-diary-device).
  markQueued(userId)
  if (persistAsked) return
  persistAsked = true
  // Asks the browser not to clear the outbox under storage pressure. Best effort.
  void navigator.storage?.persist?.().catch(() => false)
}

export async function saveEntry(
  input: NewEntry,
  photos: readonly PreparedPhoto[],
): Promise<{ photosKept: boolean }> {
  const records = photoRecords(input.clientId, photos)
  const entry = newRecord(input, records)
  askToPersist(input.userId)
  let photosKept = true
  try {
    await write(entry, records)
  } catch (error) {
    // A delivery can't go without its delivery note photo: the form keeps everything instead.
    if (!isQuotaError(error) || records.length === 0 || entry.kind !== 'diary') throw error
    const payload = { ...entry.payload, issue: entry.payload.issue && { ...entry.payload.issue } }
    if (payload.issue) payload.issue.photoPosition = null
    await write({ ...entry, payload, photoCount: 0, bytes: 0 }, [])
    photosKept = false
  }
  announce()
  return { photosKept }
}

/** Edit and send again found the refused delivery gone or on its way again: nothing was saved. */
export class EntryMovedError extends Error {
  constructor() {
    super('The refused entry is no longer refused')
    this.name = 'EntryMovedError'
  }
}

/**
 * Edit and send again: the new delivery is written and the refused one it replaces deleted in
 * one transaction, only while that one is still refused (a sync may have taken it meanwhile).
 * Otherwise nothing changes and EntryMovedError is thrown.
 */
export async function replaceEntry(
  replaces: string,
  input: NewEntry,
  photos: readonly PreparedPhoto[],
): Promise<void> {
  const records = photoRecords(input.clientId, photos)
  const entry = newRecord(input, records)
  askToPersist(input.userId)
  const db = await siteDb()
  const tx = db.transaction(['entries', 'photos'], 'readwrite')
  const old = await tx.objectStore('entries').get(replaces)
  if (old?.status !== 'refused' || old.userId !== input.userId) {
    tx.abort()
    await tx.done.catch(() => undefined)
    throw new EntryMovedError()
  }
  await deleteWithPhotos(tx, replaces)
  await Promise.all([
    tx.objectStore('entries').put(entry),
    ...records.map((p) => tx.objectStore('photos').put(p)),
    tx.done,
  ])
  announce()
}

const ownerRange = (o: Owner) =>
  IDBKeyRange.bound([o.userId, o.organizationId, ''], [o.userId, o.organizationId, '￿'])

/** This person's entries in this organization, oldest first. */
export async function listEntries(owner: Owner): Promise<OutboxEntry[]> {
  const db = await siteDb()
  return db.getAllFromIndex('entries', 'byOwner', ownerRange(owner))
}

export type KindCounts = Record<EntryKind, number>

export function countKinds(kinds: readonly EntryKind[]): KindCounts {
  const counts: KindCounts = { diary: 0, goods: 0 }
  for (const kind of kinds) counts[kind]++
  return counts
}

/** What this person hasn't synced, in any organization, by kind (the sign-out warning). */
export async function countForUser(userId: string): Promise<KindCounts> {
  const db = await siteDb()
  const theirs = await db.getAllFromIndex('entries', 'byUser', userId)
  return countKinds(theirs.map((e) => e.kind))
}

export async function getEntry(clientId: string): Promise<OutboxEntry | undefined> {
  const db = await siteDb()
  return db.get('entries', clientId)
}

export async function entryPhotos(clientId: string): Promise<OutboxPhoto[]> {
  const db = await siteDb()
  const photos = await db.getAllFromIndex('photos', 'byEntry', clientId)
  return photos.sort((a, b) => a.position - b.position)
}

export async function updateEntry(
  clientId: string,
  /** Its state only: what an entry is and holds never changes once saved. */
  patch: Partial<
    Omit<OutboxEntry, 'clientId' | 'userId' | 'organizationId' | 'kind' | 'payload' | 'label'>
  >,
): Promise<OutboxEntry | null> {
  const db = await siteDb()
  const tx = db.transaction('entries', 'readwrite')
  const current = await tx.store.get(clientId)
  if (!current) {
    await tx.done
    return null
  }
  const next: OutboxEntry = { ...current, ...patch }
  await tx.store.put(next)
  await tx.done
  announce()
  return next
}

export async function updatePhoto(photo: OutboxPhoto): Promise<void> {
  const db = await siteDb()
  await db.put('photos', photo)
}

type EntriesAndPhotos = IDBPTransaction<SiteDb, ['entries', 'photos'], 'readwrite'>

/** Deletes an entry and its photos inside the caller's transaction. */
async function deleteWithPhotos(tx: EntriesAndPhotos, clientId: string) {
  const photoKeys = await tx.objectStore('photos').index('byEntry').getAllKeys(clientId)
  await Promise.all([
    tx.objectStore('entries').delete(clientId),
    ...photoKeys.map((key) => tx.objectStore('photos').delete(key)),
  ])
}

/**
 * Removes an entry and its photos. With `unlessSending` (Undo), an entry a runner is sending
 * stays, and the answer is false.
 */
export async function removeEntry(
  clientId: string,
  options: { unlessSending?: boolean } = {},
): Promise<boolean> {
  const db = await siteDb()
  const tx = db.transaction(['entries', 'photos'], 'readwrite')
  const entry = await tx.objectStore('entries').get(clientId)
  if (!entry || (options.unlessSending && entry.status === 'sending')) {
    await tx.done
    return false
  }
  await deleteWithPhotos(tx, clientId)
  await tx.done
  announce()
  return true
}

/**
 * The sync engine takes an entry: `waiting` (or `sending`, left by a closed tab) becomes
 * `sending` in one transaction, so Undo either removed it first (null: nothing to send) or
 * finds it sending and leaves it.
 */
export async function claimEntry(clientId: string): Promise<OutboxEntry | null> {
  const db = await siteDb()
  const tx = db.transaction('entries', 'readwrite')
  const current = await tx.store.get(clientId)
  if (!current || current.status === 'refused' || current.status === 'paused') {
    await tx.done
    return null
  }
  const next: OutboxEntry = { ...current, status: 'sending' }
  await tx.store.put(next)
  await tx.done
  announce()
  return next
}

/**
 * "Remove from this phone": deletes this person's entries and photos (in one organization, or
 * all of them at sign-out). An entry being sent is left to finish. Answers how many went.
 */
export async function removeForUser(userId: string, organizationId?: string): Promise<number> {
  const db = await siteDb()
  const tx = db.transaction(['entries', 'photos'], 'readwrite')
  const theirs = await tx.objectStore('entries').index('byUser').getAll(userId)
  const gone = theirs.filter(
    (e) =>
      e.status !== 'sending' &&
      (organizationId === undefined || e.organizationId === organizationId),
  )
  for (const entry of gone) await deleteWithPhotos(tx, entry.clientId)
  await tx.done
  if (gone.length > 0) announce()
  return gone.length
}

const DAY_MS = 86_400_000
/** A refused entry is kept this long for Copy text, then deleted (decision 0031). */
export const REFUSED_KEEP_DAYS = 7

/** Too old to keep: past the server's 30-day wait, or refused more than 7 days ago. */
export function isExpired(entry: OutboxEntry, now: number): boolean {
  if (now - Date.parse(entry.savedAt) > DIARY_MAX_WAIT_DAYS * DAY_MS) return true
  if (entry.status !== 'refused') return false
  const refusedAt = Date.parse(entry.refusal?.at ?? entry.savedAt)
  return now - refusedAt > REFUSED_KEEP_DAYS * DAY_MS
}

/**
 * Retention (decision 0031): deletes, for everyone on this phone, entries older than the
 * server's 30-day limit and entries refused more than 7 days ago, with their photos. An entry
 * being sent is left to finish. Answers how many went.
 */
export async function purgeExpired(now = Date.now()): Promise<number> {
  const db = await siteDb()
  const tx = db.transaction(['entries', 'photos'], 'readwrite')
  const all = await tx.objectStore('entries').getAll()
  const gone = all.filter((e) => e.status !== 'sending' && isExpired(e, now))
  for (const entry of gone) await deleteWithPhotos(tx, entry.clientId)
  await tx.done
  if (gone.length > 0) announce()
  return gone.length
}

/** "Send without this photo": the refused photo goes, the entry waits to send again. */
export async function dropPhoto(clientId: string, position: number): Promise<void> {
  const db = await siteDb()
  const tx = db.transaction(['entries', 'photos'], 'readwrite')
  const entries = tx.objectStore('entries')
  const photos = tx.objectStore('photos')
  const entry = await entries.get(clientId)
  const photo = await photos.get([clientId, position])
  if (entry && photo) {
    const issue = entry.kind === 'diary' ? entry.payload.issue : null
    const next: OutboxEntry =
      entry.kind === 'diary' && issue?.photoPosition === position
        ? { ...entry, payload: { ...entry.payload, issue: { ...issue, photoPosition: null } } }
        : entry
    await photos.delete([clientId, position])
    await entries.put({
      ...next,
      photoCount: entry.photoCount - 1,
      bytes: Math.max(0, entry.bytes - photo.full.size - photo.thumb.size),
      status: 'waiting',
      refusal: null,
      nextAttemptAt: null,
    })
  }
  await tx.done
  announce()
}

/** After the same person signs in again: paused entries wait to send. */
export async function resumePaused(owner: Owner): Promise<number> {
  const paused = (await listEntries(owner)).filter((e) => e.status === 'paused')
  for (const e of paused) await updateEntry(e.clientId, { status: 'waiting', nextAttemptAt: null })
  return paused.length
}
