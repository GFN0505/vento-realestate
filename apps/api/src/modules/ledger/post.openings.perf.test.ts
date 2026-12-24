import { addDays } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { logger } from '@/lib/logger'
import {
  registerWorld,
  soldRow,
  stage,
  TODAY,
} from '@/modules/sales/register-import/register-import.test-world'
import { startBooks } from '@/test/factories'
import { ledgerRowCount } from './posting.test-world'

// Bulk openings (PR 3 review #2): a 2,000-sale register import with paid to date into a company
// whose books have started posts 2,000 opening entries in its commit, and its Undo 2,000 mirrors.
// Committed on the real pool so the deferred balance and mirror checks run inside the timing.
// Measured 24 Dec 2026 (local Postgres): import 17.0 s and Undo 7.4 s, against 17.0 s and 6.1 s
// with the books not started; postOpenings itself takes about 1.3 s (import) and 1.5 s (Undo).
// One key at a time it was 35.2 s and 18.8 s.
// `PERF=1 pnpm --filter @vento/api exec vitest run post.openings.perf`.

const SALES = 2_000

describe.skipIf(process.env.PERF !== '1')('2,000 openings with the books started', () => {
  it('imports within 20 s and undoes within 9 s: the openings add about 1.5 s to each', {
    timeout: 600_000,
  }, async () => {
    const w = await registerWorld(db)
    await startBooks(db, w.org, w.victoria.id, { startOn: addDays(TODAY, -30) })
    const c = w.client()
    const jobId = await stage(
      c,
      w.vg.id,
      Array.from({ length: SALES }, (_, i) => soldRow(i + 1)),
    )
    await c.sales.registerImport.check({ jobId })
    let t = performance.now()
    await c.sales.registerImport.commit({ jobId })
    const commitMs = performance.now() - t
    expect(await ledgerRowCount(db, w.org.id)).toBe(SALES * 4)
    t = performance.now()
    await c.sales.registerImport.undo({ jobId })
    const undoMs = performance.now() - t
    expect(await ledgerRowCount(db, w.org.id)).toBe(SALES * 8)
    logger.warn('opening positions perf ms (2,000 sales, books started)', {
      import: Math.round(commitMs),
      undo: Math.round(undoMs),
    })
    expect(commitMs).toBeLessThan(20_000)
    expect(undoMs).toBeLessThan(9_000)
  })
})
