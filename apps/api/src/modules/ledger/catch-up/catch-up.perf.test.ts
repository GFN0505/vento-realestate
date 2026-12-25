import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import {
  committedWorld,
  ledgerSummary,
  liveReceipt,
  sleep,
  unitNames,
} from './catch-up.committed.test-world'
import { runCatchUp } from './run'

// The catch-up's budgets (Finance slice 3 plan §9 "Performance"): a batch holds the company lock
// at most 1 s at p95, a live receipt waits at most 1.5 s at p95 during a run, and 20,000 records
// catch up in 10 minutes. Measured at CATCHUP_N records (default 2,000: 200 sales × 10 receipts)
// and extrapolated; timed on demand, as the other perf suites:
//   PERF=1 CATCHUP_N=5000 pnpm --filter @vento/api exec vitest run catch-up.perf

const N = Number(process.env.CATCHUP_N ?? 2000)
const PER_SALE = 10
const BUDGET = { batchP95Ms: 1_000, liveP95Ms: 1_500, twentyThousandSeconds: 600 }

const pct = (times: number[], p: number) =>
  [...times].sort((a, b) => a - b)[Math.min(times.length - 1, Math.ceil(times.length * p) - 1)] ??
  Number.POSITIVE_INFINITY

/**
 * Times each of the runner's transactions, from begin to commit: the lock wait behind live
 * postings in flight is in it, so under traffic this overstates how long the lock is held.
 */
function timed(batches: number[]) {
  return new Proxy(db, {
    get(target, property, receiver) {
      if (property !== 'transaction') return Reflect.get(target, property, receiver)
      return async (fn: never, ...rest: never[]) => {
        const started = performance.now()
        try {
          return await Reflect.get(target, 'transaction', target).call(target, fn, ...rest)
        } finally {
          batches.push(performance.now() - started)
        }
      }
    },
  }) as typeof db
}

describe.skipIf(process.env.PERF !== '1')(`catching up ${N} records`, () => {
  it('stays inside the batch, live receipt and total-time budgets', {
    timeout: 1_800_000,
  }, async () => {
    const built = performance.now()
    const { w, sales } = await committedWorld(unitNames(Math.ceil(N / PER_SALE)), {
      receipts: PER_SALE,
    })
    const buildMs = performance.now() - built

    const live: number[] = []
    const record = async (i: number) => {
      const started = performance.now()
      await liveReceipt(w, sales[i % sales.length] ?? '', `PERF-${i}-${live.length}`)
      live.push(performance.now() - started)
    }
    // Baseline: live receipts with no catch-up running.
    const quiet: number[] = []
    for (let i = 0; i < 10; i++) {
      const started = performance.now()
      await liveReceipt(w, sales[i] ?? '', `QUIET-${i}`)
      quiet.push(performance.now() - started)
    }

    const batches: number[] = []
    let running = true
    let i = 0
    const traffic = (async () => {
      while (running) {
        await record(i++)
        await sleep(100)
      }
    })()
    const started = performance.now()
    const out = await runCatchUp(timed(batches), w.org.id, w.victoria.id)
    const runMs = performance.now() - started
    running = false
    await traffic

    // The finishing batch (nothing to post) is not a posting batch.
    const posting = batches.slice(0, out.batches - 1).filter((ms) => ms > 0)
    const perSecond = out.posted / (runMs / 1000)
    const extrapolated = 20_000 / perSecond
    const summary = {
      records: out.posted,
      buildSeconds: Math.round(buildMs / 1000),
      runSeconds: Math.round(runMs / 100) / 10,
      recordsPerSecond: Math.round(perSecond * 10) / 10,
      batches: out.batches,
      batchMs: { p50: pct(posting, 0.5), p95: pct(posting, 0.95), max: Math.max(...posting) },
      liveReceiptMs: {
        quietP95: pct(quiet, 0.95),
        duringP50: pct(live, 0.5),
        duringP95: pct(live, 0.95),
        duringMax: Math.max(...live),
        samples: live.length,
      },
      extrapolated20kSeconds: Math.round(extrapolated),
    }
    process.stdout.write(`\nCATCH-UP PERF ${JSON.stringify(summary, null, 1)}\n`)

    expect(out.outcome).toBe('finished')
    // N catch-up records plus what live traffic recorded as the batches went.
    expect((await ledgerSummary(w)).entries.length).toBe(N + 10 + live.length)
    expect(pct(posting, 0.95)).toBeLessThan(BUDGET.batchP95Ms)
    expect(pct(live, 0.95)).toBeLessThan(BUDGET.liveP95Ms)
    expect(extrapolated).toBeLessThan(BUDGET.twentyThousandSeconds)
  })
})
