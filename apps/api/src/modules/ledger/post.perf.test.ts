import { describe, expect, it } from 'vitest'
import { logger } from '@/lib/logger'
import { withRollback } from '@/test/db'
import { startBooks } from '@/test/factories'
import { postingWorld, START } from './posting.test-world'

// The posting budget (Finance slice 2 plan §9, "Performance"): recording a receipt with the books
// started adds at most 20 ms at p95 over the books not started. Timed on demand, as the other
// perf suites: `PERF=1 pnpm --filter @vento/api exec vitest run post.perf`.

const RUNS = 40
const BUDGET_MS = 20

const p95 = (times: number[]) =>
  [...times].sort((a, b) => a - b)[Math.ceil(times.length * 0.95) - 1] ?? Number.POSITIVE_INFINITY

describe.skipIf(process.env.PERF !== '1')('posting a receipt', () => {
  it('adds at most 20 ms at p95', { timeout: 300_000 }, () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      const sub = await w.offer('A-02', w.adaeze.id)
      const time = async (prefix: string) => {
        const times: number[] = []
        for (let i = 0; i < RUNS; i++) {
          const started = performance.now()
          await w.record(w.tunde.user, sub, '1000.00', {
            reference: `${prefix}-${i}`,
            email: false,
          })
          times.push(performance.now() - started)
        }
        return p95(times)
      }
      await time('WARM')
      const before = await time('OFF')
      await startBooks(tx, w.org, w.victoria.id, { startOn: START })
      const after = await time('ON')
      logger.info('receipt p95 ms, books off → on', { before, after })
      expect(after - before).toBeLessThan(BUDGET_MS)
    }),
  )
})
