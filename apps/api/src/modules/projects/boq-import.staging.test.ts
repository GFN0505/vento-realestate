import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { importJobRows, importJobs, projects } from '@/db/schema'
import { withRollback } from '@/test/db'
import {
  archiveEntityRow,
  createEntity,
  createMember,
  createOrganization,
  createProject,
  setOverride,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { startBoqImport } from './boq-import.service'
import { MAPPING, SAMPLE, SHA, stage } from './boq-import.test-world'
import { costsWorld } from './costs.test-world'

// Staging rules (decision 0033, owner questions 3, 18 and 19): sizes, batches, who may stage,
// the 24-hour lazy discard, and what the history lists. Clocks are passed in, never read.

const HOUR = 3_600_000
const NOW = new Date('2026-12-01T09:00:00Z')

const base = {
  fileName: 'VG2.xlsx',
  fileBytes: 1,
  fileSha256: SHA,
  headerRow: 1,
  mapping: MAPPING,
}

const itemRow = (n: number) => ({
  rowNumber: n,
  cells: { description: `Item ${n}`, unit: 'm', quantity: '1', rate: '1' },
})

/** Sets a staged job's last-used time to a fixed instant. */
const usedAt = (tx: DbOrTx, jobId: string, at: Date) =>
  tx.update(importJobs).set({ updatedAt: at }).where(eq(importJobs.id, jobId))

const statusOf = async (tx: DbOrTx, id: string) =>
  (await tx.select().from(importJobs).where(eq(importJobs.id, id)))[0]?.status

describe('file and batch limits', () => {
  it('accepts a file of exactly 10 MB and 5,000 rows, and refuses one byte or one row more', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const start = (over: Record<string, number>) =>
        w.client.projects.boqImport.start({ ...base, projectId: w.vg.id, rowCount: 1, ...over })
      await expect(start({ fileBytes: 10 * 1024 * 1024, rowCount: 5_000 })).resolves.toBeDefined()
      await expect(start({ fileBytes: 10 * 1024 * 1024 + 1 })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
      })
      await expect(start({ rowCount: 5_001 })).rejects.toMatchObject({
        data: { reason: 'too_many_rows' },
        message: 'This file has 5,001 rows. Import up to 5,000 at a time.',
      })
    }))

  it('takes 500 rows in one batch and refuses 501, writing none of them', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const { jobId } = await w.client.projects.boqImport.start({
        ...base,
        projectId: w.vg.id,
        rowCount: 600,
      })
      const rows = (from: number, n: number) =>
        Array.from({ length: n }, (_, i) => itemRow(from + i))
      expect(await w.client.projects.boqImport.addRows({ jobId, rows: rows(1, 500) })).toEqual({
        received: 500,
      })
      await expect(
        w.client.projects.boqImport.addRows({ jobId, rows: rows(501, 101) }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      const kept = await tx.select().from(importJobRows).where(eq(importJobRows.jobId, jobId))
      expect(kept).toHaveLength(500)
    }))

  it('refuses a cell over 500 characters and a row sent twice in one batch', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const { jobId: id } = await w.client.projects.boqImport.start({
        ...base,
        projectId: w.vg.id,
        rowCount: 2,
      })
      await expect(
        w.client.projects.boqImport.addRows({
          jobId: id,
          rows: [{ rowNumber: 1, cells: { description: 'x'.repeat(501) } }],
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      await expect(
        w.client.projects.boqImport.addRows({ jobId: id, rows: [itemRow(1), itemRow(1)] }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    }))

  it('refuses a mapping that maps a column twice, or has no description', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const start = (mapping: Record<string, string>) =>
        w.client.projects.boqImport.start({
          ...base,
          projectId: w.vg.id,
          mapping,
          rowCount: 1,
        })
      await expect(start({ description: 'B', amount: 'B' })).rejects.toMatchObject({
        data: { reason: 'mapping_incomplete' },
        message: 'Map each column to one field only.',
      })
      await expect(start({ unit: 'C', quantity: 'D', rate: 'E' })).rejects.toMatchObject({
        data: { reason: 'mapping_incomplete' },
      })
    }))
})

describe('who can stage, and when', () => {
  it('refuses a job on an archived project or archived company, and writes no job', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const old = await createProject(tx, w.org, {
        entityId: w.victoria.id,
        name: 'Old estate',
        archived: true,
      })
      await expect(
        w.client.projects.boqImport.start({ ...base, projectId: old.id, rowCount: 1 }),
      ).rejects.toMatchObject({ data: { reason: 'project_archived' } })
      await archiveEntityRow(tx, w.parkview, w.org.owner)
      await expect(
        w.as(w.org.owner).projects.boqImport.start({ ...base, projectId: w.pv.id, rowCount: 1 }),
      ).rejects.toMatchObject({ data: { reason: 'entity_archived' } })
      const jobs = await tx.select().from(importJobs).where(eq(importJobs.organizationId, w.org.id))
      expect(jobs).toEqual([])
    }))

  it('lets Halima stage and import on her own project and nothing on another', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const halima = w.as(w.halima.user)
      const jobId = await stage(halima, w.vg.id, SAMPLE.slice(0, 2))
      expect(await halima.projects.boqImport.check({ jobId })).toMatchObject({ received: 2 })
      await expect(stage(halima, w.pv.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(stage(w.as(w.funmi.user), w.vg.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('answers NOT_FOUND to every import call with Projects costs off even when Excel import is on', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const jobId = await stage(w.client, w.vg.id)
      await setOverride(tx, w.org, { kind: 'release', key: 'projects.costs', enabled: false })
      await expect(
        w.client.projects.boqImport.start({ ...base, projectId: w.vg.id, rowCount: 1 }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(w.client.projects.boqImport.check({ jobId })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))

  it('answers NOT_FOUND with both flags off and leaves the staged rows alone', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const jobId = await stage(w.client, w.vg.id)
      await setOverride(tx, w.org, { kind: 'release', key: 'projects.costs', enabled: false })
      await setOverride(tx, w.org, { kind: 'release', key: 'platform.import', enabled: false })
      await expect(w.client.projects.boqImport.commit({ jobId })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      expect(await statusOf(tx, jobId)).toBe('staged')
      expect(
        await tx.select().from(importJobRows).where(eq(importJobRows.jobId, jobId)),
      ).toHaveLength(SAMPLE.length)
    }))

  it('refuses to add rows to a job that was imported or cancelled, and to check one', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const done = await stage(w.client, w.vg.id, [
        { description: 'Bill No. 2: Substructure' },
        { description: 'Excavation', unit: 'm³', quantity: '1', rate: '1' },
      ])
      await w.client.projects.boqImport.commit({ jobId: done })
      await expect(
        w.client.projects.boqImport.addRows({ jobId: done, rows: [itemRow(99)] }),
      ).rejects.toMatchObject({
        data: { reason: 'job_not_staged' },
        message: 'This file has already been imported.',
      })
      const cancelled = await stage(w.client, w.vg.id)
      await w.client.projects.boqImport.discard({ jobId: cancelled })
      await expect(w.client.projects.boqImport.check({ jobId: cancelled })).rejects.toMatchObject({
        data: { reason: 'job_not_staged' },
        message: 'This import was cancelled. Start again from the file.',
      })
    }))

  it('keeps a replaced job’s rows out of reach: its rows are gone and reading them is NOT_FOUND', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const first = await stage(w.client, w.vg.id)
      await stage(w.client, w.vg.id)
      expect(await tx.select().from(importJobRows).where(eq(importJobRows.jobId, first))).toEqual(
        [],
      )
      await expect(w.client.projects.boqImport.rows({ jobId: first })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))

  it('leaves a colleague’s staged job on the same project alone when someone else starts', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const second = await createMember(tx, w.org, { role: 'project_manager', name: 'Ada Eze' })
      const mine = await stage(w.client, w.vg.id)
      const theirs = await stage(w.as(second.user), w.vg.id)
      expect(await statusOf(tx, mine)).toBe('staged')
      expect(await statusOf(tx, theirs)).toBe('staged')
    }))
})

describe('the 24-hour discard', () => {
  it('keeps a job used 24 hours ago and discards it a second later, rows and all', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const ctx = await w.ctxOf(w.kunle.user)
      const input = { ...base, projectId: w.pv.id, rowCount: 1 }
      const jobId = await stage(w.as(w.org.owner), w.pv.id)
      await usedAt(tx, jobId, new Date(NOW.getTime() - 24 * HOUR))
      await startBoqImport(ctx, { ...input, projectId: w.vg.id }, NOW)
      expect(await statusOf(tx, jobId)).toBe('staged')
      await startBoqImport(ctx, { ...input, projectId: w.vg.id }, new Date(NOW.getTime() + 1000))
      expect(await statusOf(tx, jobId)).toBe('discarded')
      expect(await tx.select().from(importJobRows).where(eq(importJobRows.jobId, jobId))).toEqual(
        [],
      )
    }))

  it('counts the 24 hours from the last time the job was used', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const jobId = await stage(w.client, w.vg.id)
      await usedAt(tx, jobId, new Date('2020-01-01T00:00:00Z'))
      await w.client.projects.boqImport.check({ jobId })
      const [job] = await tx.select().from(importJobs).where(eq(importJobs.id, jobId))
      expect(job?.updatedAt.getTime()).toBeGreaterThan(Date.now() - 60_000)
    }))

  it('discards only this organization’s stale jobs when someone starts', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const other = await createOrganization(tx)
      const entity = await createEntity(tx, other)
      const project = await createProject(tx, other, {
        entityId: entity.id,
        status: 'in_construction',
      })
      const theirs = await stage(clientAs(tx, other.owner).client, project.id)
      await usedAt(tx, theirs, new Date('2020-01-01T00:00:00Z'))
      await startBoqImport(
        await w.ctxOf(w.kunle.user),
        { ...base, projectId: w.vg.id, rowCount: 1 },
        NOW,
      )
      expect(await statusOf(tx, theirs)).toBe('staged')
    }))

  it('never discards an imported job, however old', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const jobId = await stage(w.client, w.vg.id, [
        { description: 'Bill No. 2: Substructure' },
        { description: 'Excavation', unit: 'm³', quantity: '1', rate: '1' },
      ])
      await w.client.projects.boqImport.commit({ jobId })
      await tx
        .update(importJobs)
        .set({ updatedAt: new Date('2020-01-01T00:00:00Z') })
        .where(and(eq(importJobs.id, jobId)))
      await startBoqImport(
        await w.ctxOf(w.kunle.user),
        { ...base, projectId: w.vg.id, rowCount: 1 },
        NOW,
      )
      expect(await statusOf(tx, jobId)).toBe('imported')
    }))
})

describe('reading the preview and the history', () => {
  it('pages the rows in file order and narrows to the ones to fix', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const jobId = await stage(w.client, w.vg.id)
      await w.client.projects.boqImport.check({ jobId })
      const page2 = await w.client.projects.boqImport.rows({ jobId, page: 2, pageSize: 3 })
      expect(page2).toMatchObject({ page: 2, pageSize: 3, total: 7 })
      expect(page2.items.map((r) => r.rowNumber)).toEqual([10, 11, 12])
      const fix = await w.client.projects.boqImport.rows({
        jobId,
        status: 'needs_fix',
        pageSize: 1,
      })
      // Only the "9,8OO" rate (the Sundries rows keep the phase above since PR 2's review).
      expect(fix.total).toBe(1)
      expect(fix.items).toHaveLength(1)
    }))

  it('lists imported and undone jobs newest first plus the caller’s own staged job, never a discarded or another’s staged one', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const file = [
        { description: 'Bill No. 2: Substructure' },
        { description: 'Excavation', unit: 'm³', quantity: '1', rate: '1' },
      ]
      const first = await stage(w.client, w.vg.id, file, { fileName: 'first.xlsx' })
      await w.client.projects.boqImport.commit({ jobId: first })
      await w.client.projects.boqImport.undo({ jobId: first })
      const second = await stage(w.client, w.vg.id, file, { fileName: 'second.xlsx' })
      await w.client.projects.boqImport.commit({ jobId: second })
      const cancelled = await stage(w.client, w.vg.id, file, { fileName: 'cancelled.xlsx' })
      await w.client.projects.boqImport.discard({ jobId: cancelled })
      await stage(w.as(w.org.owner), w.vg.id, file, { fileName: 'owners-draft.xlsx' })
      await stage(w.client, w.vg.id, file, { fileName: 'mine.xlsx' })
      const list = await w.client.projects.boqImport.list({ projectId: w.vg.id })
      expect(list.items.map((j) => [j.fileName, j.status])).toEqual([
        ['mine.xlsx', 'staged'],
        ['second.xlsx', 'imported'],
        ['first.xlsx', 'undone'],
      ])
      const owner = await w.as(w.org.owner).projects.boqImport.list({ projectId: w.vg.id })
      expect(owner.items.map((j) => j.fileName)).toEqual([
        'owners-draft.xlsx',
        'second.xlsx',
        'first.xlsx',
      ])
    }))

  it('does not list one project’s imports on another', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      await stage(w.as(w.org.owner), w.pv.id)
      expect((await w.as(w.org.owner).projects.boqImport.list({ projectId: w.vg.id })).total).toBe(
        0,
      )
    }))
})

describe('the project record stays as it was until Import', () => {
  it('writes no BoQ items and leaves the project’s plan version alone while staging and fixing', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const [before] = await tx.select().from(projects).where(eq(projects.id, w.vg.id))
      const jobId = await stage(w.client, w.vg.id)
      await w.client.projects.boqImport.check({ jobId })
      await w.client.projects.boqImport.fixSection({
        jobId,
        section: 'Bill No. 9: Sundries',
        phase: 'superstructure',
      })
      const summary = (await w.client.projects.boq.list({ projectId: w.vg.id })).summary
      expect(summary.itemCount).toBe(0)
      const [after] = await tx.select().from(projects).where(eq(projects.id, w.vg.id))
      expect(after?.planVersion).toBe(before?.planVersion)
    }))
})
