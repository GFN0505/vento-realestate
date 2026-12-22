import { onOutboxChange } from './outbox'
import type { RunReport, SyncEngine } from './sync'
import type { EntryKind, Owner } from './types'

// When the outbox syncs (decision 0031): on start, when the connection comes back, when the
// page is visible again, every 2 minutes while anything waits, and at a failed entry's backoff.
// Only while Vento Real Estate is open; Background Sync is a follow-up.

export const SYNC_EVERY_MS = 120_000

export type SendNowOutcome = 'synced' | 'refused' | 'pending'

type Env = {
  onReconnect(listener: () => void): () => void
  /** Earliest `nextAttemptAt` among waiting entries, or null. */
  nextAttemptAt(owner: Owner): Promise<number | null>
  now(): number
  /** "2 entries synced" for entries nobody was told about yet, by kind. */
  announce(kinds: EntryKind[]): void
  /** Every run that synced something, by kind (boot refreshes the pages for deliveries). */
  synced?(kinds: EntryKind[]): void
}

export function createRunner(engine: SyncEngine, owner: Owner, env: Env) {
  let stopped = false
  let again = false
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  const waiters = new Map<string, (outcome: SendNowOutcome) => void>()

  async function schedule() {
    if (retryTimer) clearTimeout(retryTimer)
    retryTimer = null
    const at = await env.nextAttemptAt(owner)
    if (stopped || at === null) return
    retryTimer = setTimeout(() => void kick(), Math.max(0, at - env.now()))
  }

  function settle(report: RunReport) {
    const untold = report.kinds.filter((_, i) => !waiters.has(report.synced[i] ?? ''))
    for (const id of report.synced) {
      waiters.get(id)?.('synced')
      waiters.delete(id)
    }
    for (const id of report.refused) {
      waiters.get(id)?.('refused')
      waiters.delete(id)
    }
    if (untold.length > 0) env.announce(untold)
    if (report.kinds.length > 0) env.synced?.(report.kinds)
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
     * Sends one entry now (the form's save): `synced` if the server accepted it within
     * `withinMs` (the form says so, the synced toast skips it), `refused` if it said no (the
     * form shows why), else `pending` (it waits on the phone).
     */
    async sendNow(clientId: string, withinMs: number): Promise<SendNowOutcome> {
      const answered = new Promise<SendNowOutcome>((resolve) => waiters.set(clientId, resolve))
      void kick(true)
      const timeout = new Promise<SendNowOutcome>((resolve) =>
        setTimeout(() => resolve('pending'), withinMs),
      )
      const result = await Promise.race([answered, timeout])
      // Too slow: whenever it lands, the synced toast counts it.
      if (result === 'pending') waiters.delete(clientId)
      return result
    },
    stop() {
      stopped = true
      if (retryTimer) clearTimeout(retryTimer)
      clearInterval(interval)
      offReconnect()
      offChange()
      document.removeEventListener('visibilitychange', onVisible)
      for (const resolve of waiters.values()) resolve('pending')
      waiters.clear()
    },
  }
}

export type Runner = ReturnType<typeof createRunner>
