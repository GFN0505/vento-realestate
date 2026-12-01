import { beforeEach, describe, expect, it, vi } from 'vitest'
import { saveEntry } from './outbox'
import { freshPhone, HALIMA, newEntry } from './outbox.test-helpers'
import { createRunner } from './runner'
import type { RunReport, SyncEngine } from './sync'

beforeEach(freshPhone)

/** An engine whose run ends when the test says, and that reports itself running meanwhile. */
function slowEngine() {
  let running = false
  let finish: (() => void) | null = null
  const run = vi.fn(async (): Promise<RunReport> => {
    running = true
    await new Promise<void>((resolve) => {
      finish = resolve
    })
    running = false
    return { synced: [], stopped: null }
  })
  const engine: SyncEngine = { run, isRunning: () => running }
  return { engine, run, end: () => finish?.() }
}

const env = {
  onReconnect: () => () => {},
  nextAttemptAt: async () => null,
  now: Date.now,
  announce: () => {},
}

describe('outbox runner', () => {
  it("doesn't run again for this tab's own changes made during a run", async () => {
    const { engine, run, end } = slowEngine()
    const runner = createRunner(engine, HALIMA, env)
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1))

    await saveEntry(newEntry(HALIMA), [])
    end()

    await vi.waitFor(() => expect(engine.isRunning()).toBe(false))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(run).toHaveBeenCalledTimes(1)
    runner.stop()
  })

  it('looks again once the run ends when another tab saved meanwhile', async () => {
    const { engine, run, end } = slowEngine()
    const runner = createRunner(engine, HALIMA, env)
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1))

    const otherTab = new BroadcastChannel('vento-site-outbox')
    otherTab.postMessage('changed')
    await new Promise((resolve) => setTimeout(resolve, 20))
    otherTab.close()
    end()

    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2))
    end()
    runner.stop()
  })
})
