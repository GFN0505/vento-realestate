import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { boqItems, importJobRows, importJobs } from '@/db/schema'
import { type GuardName, isGuardViolation } from '@/lib/errors'
import { truncateGuardedTables, withRollback } from '@/test/db'
import { SHA } from './boq-import.test-world'
import { costsWorld } from './costs.test-world'

// The 0037 triggers: imports keep their history even against a write that skips the services.

const attempt = (tx: DbOrTx, run: (inner: DbOrTx) => Promise<unknown>) =>
  tx.transaction(async (inner) => void (await run(inner))).catch((e: unknown) => e)

async function refused(tx: DbOrTx, guard: GuardName, run: (inner: DbOrTx) => Promise<unknown>) {
  expect(isGuardViolation(await attempt(tx, run), guard), guard).toBe(true)
}

async function setup(tx: DbOrTx) {
  const w = await costsWorld(tx)
  const job = async (status: 'staged' | 'imported' = 'staged') => {
    const [row] = await tx
      .insert(importJobs)
      .values({
        organizationId: w.org.id,
        kind: 'boq',
        projectId: w.vg.id,
        fileName: 'VG2.xlsx',
        fileBytes: 10,
        fileSha256: SHA,
        headerRow: 1,
        mapping: { description: 'A', amount: 'B' },
        rowCount: 1,
        createdByUserId: w.org.owner.id,
      })
      .returning()
    if (!row) throw new Error('job insert failed')
    await tx.insert(importJobRows).values({
      organizationId: w.org.id,
      jobId: row.id,
      rowNumber: 2,
      cells: { description: 'x' },
    })
    if (status === 'imported') {
      const importedAt = new Date()
      await tx
        .update(importJobs)
        .set({
          status: 'imported',
          importedAt,
          importedByUserId: w.org.owner.id,
          // Exactly 168 hours on (the import_jobs_undo_until check).
          undoUntil: new Date(importedAt.getTime() + 7 * 86_400_000),
          summary: { items: 0 },
        })
        .where(eq(importJobs.id, row.id))
    }
    return row
  }
  return { w, job }
}

describe('import guards', () => {
  it('moves a job only along staged → imported | discarded → and imported → undone', () =>
    withRollback(async (tx) => {
      const { w, job } = await setup(tx)
      const staged = eq(importJobs.id, (await job()).id)
      const importedAt = new Date()
      await refused(tx, 'import_jobs_flow', (i) =>
        i
          .update(importJobs)
          .set({
            status: 'undone',
            importedAt,
            importedByUserId: w.org.owner.id,
            undoUntil: new Date(),
            summary: {},
            undoneAt: new Date(),
            undoneByUserId: w.org.owner.id,
          })
          .where(staged),
      )
      await refused(tx, 'import_jobs_flow', (i) =>
        i
          .update(importJobs)
          .set({ fileSha256: 'b'.repeat(64) })
          .where(staged),
      )
      await refused(tx, 'import_jobs_flow', (i) =>
        i.update(importJobs).set({ id: '0192f6a0-0000-7000-8000-0000000000aa' }).where(staged),
      )
      const imported = eq(importJobs.id, (await job('imported')).id)
      await refused(tx, 'import_jobs_flow', (i) =>
        i
          .update(importJobs)
          .set({ undoUntil: new Date(Date.now() + 99 * 86_400_000) })
          .where(imported),
      )
      await refused(tx, 'import_jobs_flow', (i) =>
        i
          .update(importJobs)
          .set({
            status: 'discarded',
            importedAt: null,
            importedByUserId: null,
            undoUntil: null,
            summary: null,
            discardedAt: new Date(),
          })
          .where(imported),
      )
    }))

  it('keeps Undo’s deadline exactly 168 hours after the import', () =>
    withRollback(async (tx) => {
      const { w } = await setup(tx)
      const at = new Date()
      const e = await tx
        .transaction(async (inner) => {
          // Born staged (0072's import_jobs_born_staged), then imported with the wrong deadline.
          const [job] = await inner
            .insert(importJobs)
            .values({
              organizationId: w.org.id,
              kind: 'boq',
              projectId: w.vg.id,
              fileName: 'VG2.xlsx',
              fileBytes: 10,
              fileSha256: SHA,
              headerRow: 1,
              mapping: { description: 'A', amount: 'B' },
              rowCount: 1,
              createdByUserId: w.org.owner.id,
            })
            .returning({ id: importJobs.id })
          await inner
            .update(importJobs)
            .set({
              status: 'imported',
              importedAt: at,
              importedByUserId: w.org.owner.id,
              undoUntil: new Date(at.getTime() + 8 * 86_400_000),
              summary: {},
            })
            .where(eq(importJobs.id, job?.id ?? ''))
        })
        .catch((error: unknown) => error)
      let cause = e as { cause?: unknown; constraint?: string }
      while (cause && !cause.constraint && cause.cause) cause = cause.cause as typeof cause
      expect(cause?.constraint).toBe('import_jobs_undo_until')
    }))

  it('deletes only a discarded job, and keeps an imported job’s rows', () =>
    withRollback(async (tx) => {
      const { job } = await setup(tx)
      const imported = await job('imported')
      await refused(tx, 'import_jobs_never_deleted', (i) =>
        i.delete(importJobs).where(eq(importJobs.id, imported.id)),
      )
      await refused(tx, 'import_job_rows_staged_only', (i) =>
        i.delete(importJobRows).where(eq(importJobRows.jobId, imported.id)),
      )
      await refused(tx, 'import_job_rows_staged_only', (i) =>
        i
          .update(importJobRows)
          .set({ status: 'ready' })
          .where(eq(importJobRows.jobId, imported.id)),
      )
      await refused(tx, 'import_job_rows_staged_only', (i) =>
        i.insert(importJobRows).values({
          organizationId: imported.organizationId,
          jobId: imported.id,
          rowNumber: 3,
          cells: {},
        }),
      )
      // A discarded job goes, rows and all (the cascade).
      const staged = await job()
      await tx
        .update(importJobs)
        .set({ status: 'discarded', discardedAt: new Date() })
        .where(eq(importJobs.id, staged.id))
      await tx.delete(importJobs).where(eq(importJobs.id, staged.id))
      expect(
        await tx.select().from(importJobRows).where(eq(importJobRows.jobId, staged.id)),
      ).toEqual([])
    }))

  it('keeps a row’s job and number, and an item’s import', () =>
    withRollback(async (tx) => {
      const { w, job } = await setup(tx)
      const staged = await job()
      await refused(tx, 'import_job_rows_staged_only', (i) =>
        i.update(importJobRows).set({ rowNumber: 9 }).where(eq(importJobRows.jobId, staged.id)),
      )
      const raw = {
        organizationId: w.org.id,
        projectId: w.vg.id,
        phaseId: w.vg.phaseOf('roofing').id,
        description: 'Roofing sheet',
        unit: 'm²',
        quantity: '1',
        rate: '0',
        amount: '0',
        sortOrder: 1,
        createdByUserId: w.org.owner.id,
      }
      const [item] = await tx
        .insert(boqItems)
        .values({ ...raw, importJobId: staged.id })
        .returning()
      await refused(tx, 'boq_items_fixed', (i) =>
        i
          .update(boqItems)
          .set({ importJobId: null })
          .where(eq(boqItems.id, item?.id ?? '')),
      )
      const imported = await job('imported')
      await refused(tx, 'boq_items_import_staged', (i) =>
        i.insert(boqItems).values({ ...raw, importJobId: imported.id }),
      )
    }))

  it('pins search_path on every 0037 function and refuses TRUNCATE', () =>
    withRollback(async (tx) => {
      const names = [
        'import_jobs_flow',
        'import_jobs_never_deleted',
        'import_job_rows_staged_only',
        'boq_items_fixed',
        'boq_items_import_staged',
      ]
      const rows = await tx.execute<{ name: string; config: string[] | null }>(sql`
        select proname as name, proconfig as config from pg_proc
        where proname in (${sql.join(
          names.map((n) => sql`${n}`),
          sql`, `,
        )})`)
      expect(rows.rows.map((r) => [r.name, r.config]).sort()).toEqual(
        names.map((n) => [n, ['search_path=pg_catalog, public, pg_temp']]).sort(),
      )
      expect(await truncateGuardedTables(tx)).toEqual(
        expect.arrayContaining(['import_jobs', 'import_job_rows']),
      )
    }))
})
