import type { CreateDiaryEntryInput, CreateDiaryEntryOutput } from '@vento/shared'
import { backoffMs, classifySendError, type SendOutcome } from './classify'
import {
  claimEntry,
  entryPhotos,
  listEntries,
  purgeExpired,
  removeEntry,
  updateEntry,
  updatePhoto,
} from './outbox'
import { setProgress } from './progress'
import type { OutboxEntry, OutboxPhoto, Owner } from './types'
import { classifyUploadError, type UploadOutcome } from './upload-outcome'

// The sync engine (decision 0031), framework-free so it can be tested with a fake API and clock.
// Oldest first, one entry at a time: each photo's full file then its thumbnail, then one
// `diary.create` with the phone-made clientId, so a retry after a timeout returns the stored
// entry instead of making a second. One runner per browser through Web Locks; the server's
// idempotency is the backstop where locks don't exist.

export class UploadFailure extends Error {
  constructor(
    override readonly cause: unknown,
    /** The upload the server started before it failed, if any (aborted on too_many_uploads). */
    readonly fileId: string | null,
  ) {
    super('upload failed')
  }
}

type LockManagerLike = {
  request(
    name: string,
    options: { ifAvailable: true },
    callback: (lock: unknown) => Promise<void>,
  ): Promise<unknown>
}

export type SyncDeps = {
  create(input: CreateDiaryEntryInput, signal: AbortSignal): Promise<CreateDiaryEntryOutput>
  /** Uploads one file as a site photo and returns its file id; throws UploadFailure. */
  upload(file: File, onPaused: (paused: boolean) => void): Promise<string>
  abortUpload(fileId: string): Promise<void>
  isOnline(): boolean
  now(): number
  locks?: LockManagerLike | null
  /** How long a create may take before it counts as a timeout (and is retried). */
  createTimeoutMs?: number
}

export type RunReport = {
  synced: string[]
  /** Why the run ended early, if it did. */
  stopped: 'offline' | 'retry' | 'paused' | 'busy' | null
}

const LOCK = 'vento-site-sync'
const EMPTY_BUSY: RunReport = { synced: [], stopped: 'busy' }

/** `gone`: removed (Undo) or no longer waiting before the engine took it; nothing was sent. */
type Result = 'synced' | 'refused' | 'retry' | 'paused' | 'gone'

export function createSyncEngine(deps: SyncDeps) {
  let running = false

  function inputFor(entry: OutboxEntry, photos: OutboxPhoto[]): CreateDiaryEntryInput {
    return {
      ...entry.payload,
      clientId: entry.clientId,
      expectedUserId: entry.userId,
      savedOnDeviceAt: entry.savedAt,
      queued: entry.waited,
      photos: photos.map((p) => ({
        position: p.position,
        // Uploaded: both are set (checked by the caller).
        fileId: p.fileId ?? '',
        thumbFileId: p.thumbFileId ?? '',
        takenAt: p.takenAt,
        timeSource: p.timeSource,
        location: p.location,
        locationSource: p.locationSource,
      })),
    }
  }

  async function uploadOne(
    photo: OutboxPhoto,
    which: 'full' | 'thumb',
    clientId: string,
  ): Promise<string> {
    const name = `site-photo-${photo.position + 1}${which === 'thumb' ? '-thumb' : ''}.jpg`
    const file = new File([photo[which]], name, { type: 'image/jpeg' })
    try {
      return await deps.upload(file, (paused) => setProgress(clientId, { paused }))
    } catch (error) {
      if (error instanceof UploadFailure && error.fileId) {
        photo.abandoned = [...photo.abandoned, error.fileId]
        await updatePhoto(photo)
      }
      throw error
    }
  }

  /** Uploads what isn't uploaded yet, keeping each file id as soon as it exists. */
  async function uploadPhotos(entry: OutboxEntry, photos: OutboxPhoto[]): Promise<UploadOutcome> {
    for (const [i, photo] of photos.entries()) {
      if (photo.status === 'uploaded' && photo.fileId && photo.thumbFileId) continue
      setProgress(entry.clientId, { photo: i + 1, of: photos.length, paused: false })
      try {
        photo.fileId ??= await uploadOne(photo, 'full', entry.clientId)
        await updatePhoto(photo)
        photo.thumbFileId ??= await uploadOne(photo, 'thumb', entry.clientId)
        photo.status = 'uploaded'
        await updatePhoto(photo)
      } catch (error) {
        const outcome = classifyUploadError(error instanceof UploadFailure ? error.cause : error)
        if (outcome.kind === 'photo_rejected') {
          photo.status = 'rejected'
          await updatePhoto(photo)
        }
        return outcome
      }
    }
    return { kind: 'ok' }
  }

  /** On too_many_uploads: drop this person's own abandoned uploads, then try again later. */
  async function abortAbandoned(owner: Owner) {
    for (const entry of await listEntries(owner)) {
      for (const photo of await entryPhotos(entry.clientId)) {
        if (photo.abandoned.length === 0) continue
        await Promise.allSettled(photo.abandoned.map((id) => deps.abortUpload(id)))
        await updatePhoto({ ...photo, abandoned: [] })
      }
    }
  }

  async function settle(
    entry: OutboxEntry,
    outcome: SendOutcome | UploadOutcome,
    owner: Owner,
  ): Promise<Result> {
    if (outcome.kind === 'too_many') await abortAbandoned(owner)
    if (outcome.kind === 'retry' || outcome.kind === 'too_many' || outcome.kind === 'reupload') {
      const attempts = entry.attempts + 1
      await updateEntry(entry.clientId, {
        status: 'waiting',
        attempts,
        nextAttemptAt: deps.now() + backoffMs(attempts),
        waited: true,
      })
      return 'retry'
    }
    if (outcome.kind === 'pause') {
      await updateEntry(entry.clientId, { status: 'paused', waited: true })
      return 'paused'
    }
    if (outcome.kind === 'ok') return 'retry'
    const reason = outcome.kind === 'photo_rejected' ? 'photo' : outcome.reason
    await updateEntry(entry.clientId, {
      status: 'refused',
      refusal: { reason, message: outcome.message, at: new Date(deps.now()).toISOString() },
    })
    return 'refused'
  }

  async function sendOne(listed: OutboxEntry, owner: Owner): Promise<Result> {
    const entry = await claimEntry(listed.clientId)
    if (!entry) return 'gone'
    try {
      const photos = await entryPhotos(entry.clientId)
      for (let round = 0; ; round++) {
        const uploaded = await uploadPhotos(entry, photos)
        if (uploaded.kind !== 'ok') return await settle(entry, uploaded, owner)
        setProgress(entry.clientId, { saving: true })
        try {
          const signal = AbortSignal.timeout(deps.createTimeoutMs ?? 30_000)
          await deps.create(inputFor(entry, photos), signal)
        } catch (error) {
          const outcome = classifySendError(error, entry.label.projectName)
          if (outcome.kind !== 'reupload' || round >= 1) {
            return await settle(entry, outcome, owner)
          }
          // Swept after 24 hours unattached: upload those photos again, then save again.
          for (const p of photos) {
            if (!outcome.fileIds.some((id) => id === p.fileId || id === p.thumbFileId)) continue
            Object.assign(p, { fileId: null, thumbFileId: null, status: 'pending' })
            await updatePhoto(p)
          }
          continue
        }
        await removeEntry(entry.clientId)
        return 'synced'
      }
    } finally {
      setProgress(entry.clientId, null)
    }
  }

  async function drain(owner: Owner, force: boolean): Promise<RunReport> {
    const synced: string[] = []
    // Retention first: nothing past the server's limit, or refused a week ago, is kept or sent.
    await purgeExpired(deps.now()).catch(() => 0)
    if (!deps.isOnline()) return { synced, stopped: 'offline' }
    for (const entry of await listEntries(owner)) {
      // An entry a closed tab left mid-send is simply sent again (same clientId).
      if (entry.status === 'refused' || entry.status === 'paused') continue
      if (!force && entry.nextAttemptAt !== null && entry.nextAttemptAt > deps.now()) {
        return { synced, stopped: 'retry' }
      }
      const result = await sendOne(entry, owner)
      if (result === 'synced') synced.push(entry.clientId)
      if (result === 'retry') return { synced, stopped: 'retry' }
      if (result === 'paused') {
        // The session ended: everything else waits for the same person too.
        for (const rest of await listEntries(owner)) {
          if (rest.status === 'waiting') await updateEntry(rest.clientId, { status: 'paused' })
        }
        return { synced, stopped: 'paused' }
      }
    }
    return { synced, stopped: null }
  }

  /** One pass over this person's outbox. Answers `busy` when another runner has it. */
  async function run(owner: Owner, options: { force?: boolean } = {}): Promise<RunReport> {
    if (running) return EMPTY_BUSY
    running = true
    try {
      const force = options.force ?? false
      if (!deps.locks) return await drain(owner, force)
      let report: RunReport = EMPTY_BUSY
      await deps.locks.request(LOCK, { ifAvailable: true }, async (lock) => {
        if (lock) report = await drain(owner, force)
      })
      return report
    } finally {
      running = false
    }
  }

  return { run, isRunning: () => running }
}

export type SyncEngine = ReturnType<typeof createSyncEngine>
