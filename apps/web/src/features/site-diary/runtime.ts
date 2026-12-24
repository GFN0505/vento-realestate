import type { FilePurpose, Me } from '@vento/shared'
import { connection } from '@vento/ui/lib/connection'
import { notify } from '@/lib/notify'
import { client } from '@/lib/orpc'
import { MultipartUpload } from '@/lib/upload/multipart-upload'
import { DIARY_TOAST } from './diary-toast'
import { kindsWords } from './outbox/kind-words'
import { countKinds, listEntries, resumePaused } from './outbox/outbox'
import { createRunner, type Runner } from './outbox/runner'
import { createSyncEngine, UploadFailure } from './outbox/sync'
import type { Owner } from './outbox/types'

// The outbox's engine and runner wired to the real API (decision 0031). Started once per
// signed-in person by boot.ts; the diary and receive forms ask it to send a fresh save at once.

let current: { owner: Owner; runner: Runner; isRunning: () => boolean } | null = null
/** What the last `me` said about purchasing: words a refused delivery (null: not known). */
let purchasing: boolean | null = null
/** After deliveries sync in the background: refresh what's left, the PO and Home (boot.ts). */
let goodsSynced: () => void = () => {}

export function onGoodsSynced(listener: () => void) {
  goodsSynced = listener
}

async function upload(
  file: File,
  onPaused: (paused: boolean) => void,
  purpose: FilePurpose,
): Promise<string> {
  const job = new MultipartUpload(file, {
    purpose,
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

export function ownerOf(me: Me): Owner | null {
  return me.organization ? { userId: me.user.id, organizationId: me.organization.id } : null
}

/**
 * Starts (or keeps) the runner for this person; a different person stops the last one's. Called
 * on every successful `me`, so entries an expired session paused go as soon as the same person
 * is signed in again.
 */
export function startRuntime(owner: Owner, purchasingOn?: boolean): Runner {
  if (purchasingOn !== undefined) purchasing = purchasingOn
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
    receive: (input, signal) => client.projects.goods.receive(input, { signal }),
    upload,
    purchasingOn: () => purchasing,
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
    announce: (kinds) =>
      notify((toast) => toast.success(`${kindsWords(countKinds(kinds))} synced`, DIARY_TOAST)),
    synced: (kinds) => {
      if (kinds.includes('goods')) goodsSynced()
    },
  })
  void resumed.then(() => runner.kick(true))
  current = { owner, runner, isRunning: engine.isRunning }
  return runner
}

export function stopRuntime() {
  current?.runner.stop()
  current = null
  purchasing = null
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
