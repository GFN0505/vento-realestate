import type { Me } from '@vento/shared'
import { connection } from '@/lib/connection'
import { notify } from '@/lib/notify'
import { client } from '@/lib/orpc'
import { MultipartUpload } from '@/lib/upload/multipart-upload'
import { DIARY_TOAST } from './diary-toast'
import { listEntries, resumePaused } from './outbox/outbox'
import { createRunner, type Runner } from './outbox/runner'
import { createSyncEngine, UploadFailure } from './outbox/sync'
import type { Owner } from './outbox/types'

// The outbox's engine and runner wired to the real API (decision 0031). Started once per
// signed-in person by boot.ts; the entry form asks it to send a fresh save at once.

let current: { owner: Owner; runner: Runner; isRunning: () => boolean } | null = null

async function upload(file: File, onPaused: (paused: boolean) => void): Promise<string> {
  const job = new MultipartUpload(file, {
    purpose: 'site_photo',
    api: client.files,
    // One part per photo: concurrency only matters for big files.
    concurrency: 1,
    onPhase: (phase) => onPaused(phase === 'paused'),
  })
  try {
    return (await job.run()).fileId
  } catch (error) {
    throw new UploadFailure(error, job.id)
  }
}

async function nextAttemptAt(owner: Owner): Promise<number | null> {
  const times = (await listEntries(owner))
    .filter((e) => e.status === 'waiting' && e.nextAttemptAt !== null)
    .map((e) => e.nextAttemptAt as number)
  return times.length > 0 ? Math.min(...times) : null
}

const synced = (n: number) => (n === 1 ? '1 entry synced' : `${n} entries synced`)

export function ownerOf(me: Me): Owner | null {
  return me.organization ? { userId: me.user.id, organizationId: me.organization.id } : null
}

/**
 * Starts (or keeps) the runner for this person; a different person stops the last one's. Called
 * on every successful `me`, so entries an expired session paused go as soon as the same person
 * is signed in again.
 */
export function startRuntime(owner: Owner): Runner {
  const running = runnerFor(owner)
  if (running) {
    void resumePaused(owner)
      .then((n) => {
        if (n > 0) void running.kick(true)
      })
      .catch(() => undefined)
    return running
  }
  current?.runner.stop()
  const engine = createSyncEngine({
    create: (input, signal) => client.projects.diary.create(input, { signal }),
    upload,
    abortUpload: (fileId) => client.files.abortUpload({ fileId }),
    isOnline: connection.isOnline,
    now: Date.now,
    locks: typeof navigator !== 'undefined' && navigator.locks ? navigator.locks : null,
  })
  // Signed in again as the same person: what the expired session paused can go.
  const resumed = resumePaused(owner).catch(() => 0)
  const runner = createRunner(engine, owner, {
    onReconnect: connection.onReconnect,
    nextAttemptAt,
    now: Date.now,
    announce: (n) => notify((toast) => toast.success(synced(n), DIARY_TOAST)),
  })
  void resumed.then(() => runner.kick(true))
  current = { owner, runner, isRunning: engine.isRunning }
  return runner
}

export function stopRuntime() {
  current?.runner.stop()
  current = null
}

/** The running runner for this person, if any (the form's save). */
export function runnerFor(owner: Owner): Runner | null {
  return current &&
    current.owner.userId === owner.userId &&
    current.owner.organizationId === owner.organizationId
    ? current.runner
    : null
}

/** Resolves once no sync is running (a new version never takes over mid-send). */
export async function whenSyncIdle(): Promise<void> {
  while (current?.isRunning()) await new Promise((resolve) => setTimeout(resolve, 500))
}

/** Try again, from the queue sheet: send whatever waits, now. */
export function kickCurrent() {
  void current?.runner.kick(true)
}
