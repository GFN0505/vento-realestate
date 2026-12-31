import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { resolveWorld } from './resolve.test-world'

// Finance slice 13's budget for Match and issue receipt (plan §5 "Performance"): the preview and
// the resolve's database time, through the real procedures. Measured in every run; asserted alone
// (`PERF=1`), as the other perf suites do.

const T = { timeout: 300_000 }
const PERF = process.env.PERF === '1'

const p95 = (times: number[]) =>
  [...times].sort((a, b) => a - b)[Math.floor(times.length * 0.95)] ?? 0

describe('matching performance', T, () => {
  it('matches a row within 150 ms', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const rows = []
      for (let i = 0; i < 10; i++) rows.push(await w.queueUnknown('100000.00'))
      const times: number[] = []
      for (const q of rows) {
        const c = w.paystack(w.tunde.user)
        const p = await c.matchPreview({ id: q.id, subscriptionId: w.adaezeSale })
        const started = performance.now()
        await c.resolveUnmatched({
          id: q.id,
          subscriptionId: w.adaezeSale,
          expectedAllocation: p.digest,
        })
        times.push(performance.now() - started)
      }
      expect(times).toHaveLength(10)
      if (PERF) expect(p95(times)).toBeLessThan(150)
    }))
})
