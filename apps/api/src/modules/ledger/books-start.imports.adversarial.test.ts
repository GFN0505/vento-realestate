import { addDays } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { booksSettings, importJobs, subscriptions } from '@/db/schema'
import {
  type RegisterWorld,
  registerWorld,
  soldRow,
  stage,
  TODAY,
} from '@/modules/sales/register-import/register-import.test-world'
import { withRollback } from '@/test/db'
import { ledgerReady, startBooks } from '@/test/factories'
import { ledgerOf, ledgerRowCount } from './posting.test-world'

// The register import beside the opening balances (Finance slice 3 plan §4, owner Q1 and Q2),
// hunting past post.openings.test.ts: a sales-only import still works while the round waits;
// an Undo is refused while it waits and works once approved or cancelled; a second Undo of the
// same job finds nothing to post; Undo of an import counted in the opening balances posts one
// fresh entry only.

const START = addDays(TODAY, -30)

async function imported(w: RegisterWorld, rows = [soldRow(1)]) {
  const c = w.client()
  const jobId = await stage(c, w.vg.id, rows)
  await c.sales.registerImport.check({ jobId })
  await c.sales.registerImport.commit({ jobId })
  return jobId
}

async function waiting(w: RegisterWorld, on: boolean) {
  await ledgerReady(w.tx, w.org)
  const values = { ledgerStartOn: START, openingSentAt: on ? new Date() : null }
  await w.tx
    .insert(booksSettings)
    .values({ organizationId: w.org.id, entityId: w.victoria.id, ...values })
    .onConflictDoUpdate({
      target: [booksSettings.organizationId, booksSettings.entityId],
      set: values,
    })
}

describe('register imports while opening balances wait', { timeout: 120_000 }, () => {
  it('still takes an import with no paid to date, and refuses one with it', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      await waiting(w, true)
      const c = w.client()
      const salesOnly = await stage(c, w.vg.id, [soldRow(1, { paidToDate: '', paidAsAt: '' })])
      await c.sales.registerImport.check({ jobId: salesOnly })
      await expect(c.sales.registerImport.commit({ jobId: salesOnly })).resolves.toBeTruthy()
      const withPaid = await stage(c, w.vg.id, [soldRow(2, { unitNumber: 'B-02' })])
      await c.sales.registerImport.check({ jobId: withPaid })
      await expect(c.sales.registerImport.commit({ jobId: withPaid })).rejects.toMatchObject({
        data: { reason: 'openings_waiting' },
      })
    }))

  it('takes the same import once the request is cancelled, and refuses an Undo only while it waits', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const jobId = await imported(w)
      await waiting(w, true)
      await expect(w.client().sales.registerImport.undo({ jobId })).rejects.toMatchObject({
        data: { reason: 'openings_waiting' },
      })
      await waiting(w, false)
      await expect(w.client().sales.registerImport.undo({ jobId })).resolves.toBeTruthy()
      const [job] = await tx
        .select({ status: importJobs.status })
        .from(importJobs)
        .where(eq(importJobs.id, jobId))
      expect(job?.status).toBe('undone')
    }))
})

describe('Undo of an import counted in the opening balances', { timeout: 120_000 }, () => {
  it('posts one fresh entry, and a second Undo of the same job is refused with nothing posted', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const jobId = await imported(w)
      await startBooks(tx, w.org, w.victoria.id, { startOn: START })
      await w.client().sales.registerImport.undo({ jobId })
      const rows = await ledgerRowCount(tx, w.org.id)
      await expect(w.client().sales.registerImport.undo({ jobId })).rejects.toMatchObject({
        code: expect.stringMatching(/^(CONFLICT|BAD_REQUEST|NOT_FOUND)$/),
      })
      expect(await ledgerRowCount(tx, w.org.id)).toBe(rows)
      const entries = await ledgerOf(tx, w.org.id, w.victoria.id)
      expect(entries.map((e) => e.key)).toEqual(['opening_position:undone_covered'])
      const left = await tx
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(
          and(eq(subscriptions.organizationId, w.org.id), eq(subscriptions.importJobId, jobId)),
        )
      expect(left).toEqual([])
    }))
})
