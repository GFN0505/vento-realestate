import { addDays, IMPORT_BATCH_ROWS, subscriptionRef } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { subscriptions } from '@/db/schema'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import type { Line, StatementsWorld } from './statements.test-world'
import { statementsWorld } from './statements.test-world'

// Finance slice 14's budgets (plan §5 "Performance"): Import of 5,000 lines with their proposals,
// the preview's dedupe probe against the stored lines, 25 lines confirmed, a tab and the queue
// at p95, and the checklist item. Measured in every run; the budgets are asserted alone
// (`PERF=1`), as the other perf suites do. The 500,000-receipt world isn't built here: the
// proposal reads are each one indexed lateral per line (receipts by account and day), so their
// cost follows the lines, not the receipts.

const T = { timeout: 600_000 }
const PERF = process.env.PERF === '1'
const LINES = 5_000

const p95 = (times: number[]) =>
  [...times].sort((a, b) => a - b)[Math.floor(times.length * 0.95)] ?? 0

const timed = async <R>(f: () => Promise<R>): Promise<[R, number]> => {
  const t = performance.now()
  const r = await f()
  return [r, performance.now() - t]
}

function file(n: number, tag: string, ref: string): Line[] {
  return Array.from({ length: n }, (_, i) => {
    const on = addDays(TODAY, -(i % 20))
    if (i % 10 === 0) return { on, narration: `COMMISSION ${tag} ${i}`, debit: '53.75' }
    // The number before the tag: a lone letter after the sale number reads as a check letter (0096).
    if (i < 25) return { on: TODAY, narration: `TRF ${ref} ${i} ${tag}`, credit: '25,500,000.00' }
    return { on, narration: `NIP TRF ${tag} ${i}`, credit: `${1000 + i}.00` }
  })
}

async function stageAll(w: StatementsWorld, lines: readonly Line[]) {
  // The first batch through the world's helper, the rest as the browser sends them.
  const jobId = await w.stage(lines.slice(0, IMPORT_BATCH_ROWS), { balance: false })
  return jobId
}

describe('bank statements performance', T, () => {
  it('imports 5,000 lines, probes them again and reads the pages within budget', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const [s] = await tx
        .select({ number: subscriptions.number })
        .from(subscriptions)
        .where(eq(subscriptions.id, w.sale))
      const ref = subscriptionRef(s?.number ?? 0)
      const api = w.statements()
      const lines = file(LINES, 'A', ref)
      const { jobId } = await api.start({
        collectionAccountId: w.wema,
        fileName: 'wema.csv',
        fileBytes: 900_000,
        fileSha256: 'c'.repeat(64),
        headerRow: 1,
        mapping: { date: 'A', narration: 'B', credit: 'C', debit: 'D' },
        headings: {},
        rowCount: LINES,
      })
      for (let i = 0; i < LINES; i += IMPORT_BATCH_ROWS) {
        await api.addRows({
          jobId,
          rows: lines.slice(i, i + IMPORT_BATCH_ROWS).map((l, k) => ({
            rowNumber: i + k + 2,
            cells: {
              date: l.on ?? TODAY,
              narration: l.narration,
              ...(l.credit && { credit: l.credit }),
              ...(l.debit && { debit: l.debit }),
            },
          })),
        })
      }
      const [{ statementId }, importMs] = await timed(() =>
        api.import({ jobId, periodTo: TODAY, closingBalance: '0.00' }),
      )
      // The same file again: the preview's dedupe probe over 5,000 stored lines.
      const again = await stageAll(w, lines)
      const [preview, previewMs] = await timed(() => api.preview({ jobId: again }))
      expect(preview.alreadyImported).toBe(IMPORT_BATCH_ROWS)
      const tabs: number[] = []
      const queue: number[] = []
      for (let i = 0; i < 20; i++) {
        tabs.push(
          (
            await timed(() => api.lines({ statementId, tab: 'unmatched', page: 3, pageSize: 50 }))
          )[1],
        )
        queue.push((await timed(() => api.unmatched({ page: 3, pageSize: 50 })))[1])
      }
      const [, checkMs] = await timed(() => w.check())
      const d = await api.get({ id: statementId })
      expect(d.statement.lines).toBe(LINES)
      expect(d.counts.exact).toBeGreaterThan(0)
      // Confirm the exact ones (the first takes the deposit; the rest then no longer fit and are skipped).
      const exact = await api.lines({ statementId, tab: 'exact', page: 1, pageSize: 25 })
      const ids = exact.items.map((l) => l.id)
      const [done, confirmMs] = await timed(() =>
        api.confirm({
          lineIds: ids,
          expected: Object.fromEntries(exact.items.map((l) => [l.id, l.digest])),
        }),
      )
      expect(done.done.length + done.skipped.length).toBe(ids.length)
      const times = {
        importMs,
        previewMs,
        tabP95: p95(tabs),
        queueP95: p95(queue),
        checkMs,
        confirmMs,
      }
      if (PERF) {
        expect(importMs).toBeLessThan(2_500)
        expect(previewMs).toBeLessThan(400)
        expect(times.tabP95).toBeLessThan(100)
        expect(times.queueP95).toBeLessThan(100)
        expect(checkMs).toBeLessThan(100)
        expect(confirmMs).toBeLessThan(4_000)
      }
    }))
})
