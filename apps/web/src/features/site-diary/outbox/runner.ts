import { onOutboxChange } from './outbox'
import type { RunReport, SyncEngine } from './sync'
import type { Owner } from './types'

// When the outbox syncs (decision 0031): on start, when the connection comes back, when the
// page is visible again, every 2 minutes while anything waits, and at a failed entry's backoff.
// Only while Vento Real Estate is open; Background Sync is a follow-up.

export const SYNC_EVERY_MS = 120_000

type Env = {
  onReconnect(listener: () => void): () => void
  /** Earliest `nextAttemptAt` among waiting entries, or null. */
  nextAttemptAt(owner: Owner): Promise<number | null>
  now(): number
  /** "2 entries synced" for entries nobody was told about yet. */
  announce(count: number): void
}

export function createRunner(engine: SyncEngine, owner: Owner, env: Env) {
  let stopped = false
  let again = false
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  const waiters = new Map<string, (synced: boolean) => void>()

  async function schedule() {
    if (retryTimer) clearTimeout(retryTimer)
    retryTimer = null
    const at = await env.nextAttemptAt(owner)
    if (stopped || at === null) return
    retryTimer = setTimeout(() => void kick(), Math.max(0, at - env.now()))
  }

  function settle(report: RunReport) {
    const untold = report.synced.filter((id) => !waiters.has(id))
    for (const id of report.synced) {
      waiters.get(id)?.(true)
      waiters.delete(id)
    }
    if (untold.length > 0) env.announce(untold.length)
  }

  async function kick(force = false): Promise<void> {
    if (stopped) return
    const report = await engine.run(owner, { force })
    if (report.stopped === 'busy') {
      // Another run holds it: look again once it ends.
      again = true
      return
    }
    settle(report)
    if (again) {
      again = false
      return kick(false)
    }
    await schedule()
  }

  const onVisible = () => {
    if (document.visibilityState === 'visible') void kick()
  }
  const offReconnect = env.onReconnect(() => void kick(true))
  // A save in another tab while this one sends: look again once the run ends. This tab's own
  // changes (the engine's status updates included) never set it, or every run would repeat.
  const offChange = onOutboxChange((from) => {
    if (from === 'other' && engine.isRunning()) again = true
  })
  document.addEventListener('visibilitychange', onVisible)
  const interval = setInterval(() => void kick(), SYNC_EVERY_MS)
  void kick(true)

  return {
    kick,
    /**
     * Sends one entry now (the form's save) and resolves true if the server accepted it within
     * `withinMs`; the toast then says "Entry saved" and the synced toast skips it.
     */
    async sendNow(clientId: string, withinMs: number): Promise<boolean> {
      const accepted = new Promise<boolean>((resolve) => waiters.set(clientId, resolve))
      void kick(true)
      const timeout = new Promise<boolean>((resolve) => setTimeout(() => resolve(false), withinMs))
      const result = await Promise.race([accepted, timeout])
      // Too slow: whenever it lands, the synced toast counts it.
      if (!result) waiters.delete(clientId)
      return result
    },
    stop() {
      stopped = true
      if (retryTimer) clearTimeout(retryTimer)
      clearInterval(interval)
      offReconnect()
      offChange()
      document.removeEventListener('visibilitychange', onVisible)
      for (const resolve of waiters.values()) resolve(false)
      waiters.clear()
    },
  }
}

export type Runner = ReturnType<typeof createRunner>
