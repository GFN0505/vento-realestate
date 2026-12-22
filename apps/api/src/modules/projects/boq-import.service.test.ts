import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, boqItems, importJobRows, importJobs, materials } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createBoqItem, setOverride } from '@/test/factories'
import { commitBoqImport, startBoqImport, undoBoqImport } from './boq-import.service'
import { MAPPING, SAMPLE, SHA, stage } from './boq-import.test-world'
import { checkBudgetsNow, costsWorld, itemInput, ran } from './costs.test-world'

const DAY = 86_400_000

/** Stage SAMPLE, fix its section and typo, and import it. */
async function imported(w: Awaited<ReturnType<typeof costsWorld>>) {
  const jobId = await stage(w.client, w.vg.id)
  await w.client.projects.boqImport.check({ jobId })
  await w.client.projects.boqImport.fixSection({
    jobId,
    section: 'Bill No. 9: Sundries',
    phase: 'superstructure',
  })
  await w.client.projects.boqImport.fixRow({
    jobId,
    rowNumber: 13,
    expectedVersion: 2,
    set: { rate: '9800' },
  })
  return { jobId, ...(await w.client.projects.boqImport.commit({ jobId })) }
}

describe('staging a BoQ file', () => {
  it('refuses an incomplete mapping and a file over 5,000 rows', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const base = {
        projectId: w.vg.id,
        fileName: 'VG2.xlsx',
        fileBytes: 1,
        fileSha256: SHA,
        headerRow: 1,
      }
      await expect(
        w.client.projects.boqImport.start({ ...base, mapping: { description: 'B' }, rowCount: 1 }),
      ).rejects.toMatchObject({ data: { reason: 'mapping_incomplete' } })
      await expect(
        w.client.projects.boqImport.start({ ...base, mapping: MAPPING, rowCount: 6200 }),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'too_many_rows' },
        message: 'This file has 6,200 rows. Import up to 5,000 at a time.',
      })
    }))

  it('takes batches in any order, replays one idempotently, and refuses extra rows', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const { jobId } = await w.client.projects.boqImport.start({
        projectId: w.vg.id,
        fileName: 'VG2.xlsx',
        fileBytes: 1,
        fileSha256: SHA,
        headerRow: 6,
        mapping: MAPPING,
        rowCount: 3,
      })
      const row = (n: number, rate: string) => ({
        rowNumber: n,
        cells: { description: `Item ${n}`, unit: 'm', quantity: '1', rate },
      })
      await w.client.projects.boqImport.addRows({ jobId, rows: [row(9, '3')] })
      await w.client.projects.boqImport.addRows({ jobId, rows: [row(7, '1'), row(8, '2')] })
      expect(await w.client.projects.boqImport.addRows({ jobId, rows: [row(9, '30')] })).toEqual({
        received: 3,
      })
      await expect(
        w.client.projects.boqImport.addRows({ jobId, rows: [row(10, '4')] }),
      ).rejects.toMatchObject({ data: { reason: 'too_many_rows' } })
      const [nine] = await tx
        .select({ cells: importJobRows.cells })
        .from(importJobRows)
        .where(and(eq(importJobRows.jobId, jobId), eq(importJobRows.rowNumber, 9)))
      expect(nine?.cells).toMatchObject({ rate: '30' })
    }))

  it('refuses to check before every row arrived', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const { jobId } = await w.client.projects.boqImport.start({
        projectId: w.vg.id,
        fileName: 'VG2.xlsx',
        fileBytes: 1,
        fileSha256: SHA,
        headerRow: 6,
        mapping: MAPPING,
        rowCount: 4,
      })
      await w.client.projects.boqImport.addRows({
        jobId,
        rows: [{ rowNumber: 7, cells: { description: 'Bill No. 1: Preliminaries' } }],
      })
      await expect(w.client.projects.boqImport.check({ jobId })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'rows_missing' },
        message: 'Only 1 of 4 rows arrived. Send the file again.',
      })
    }))

  it('checks every row: sections carried down, a subtotal skipped, what needs fixing', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const jobId = await stage(w.client, w.vg.id, SAMPLE, { batch: 3 })
      const counts = await w.client.projects.boqImport.check({ jobId })
      // "Bill No. 9: Sundries" doesn't read as a phase, so its rows keep Substructure from above.
      expect(counts).toMatchObject({
        ready: 3,
        needsFix: 1,
        headings: 2,
        subtotals: 1,
        newMaterials: 1,
        total: '13160000.00',
        received: 7,
        rowCount: 7,
      })
      const toFix = await w.client.projects.boqImport.rows({ jobId, status: 'needs_fix' })
      expect(toFix.items.map((r) => [r.rowNumber, r.problems.map((p) => p.code)])).toEqual([
        [13, ['rate_unreadable']],
      ])
      expect((await w.client.projects.boqImport.rows({ jobId })).items[5]).toMatchObject({
        phase: 'substructure',
        values: { section: 'Bill No. 9: Sundries' },
      })
      const all = await w.client.projects.boqImport.rows({ jobId })
      expect(all.items[2]).toMatchObject({
        material: { id: w.cement.id, name: 'Cement 42.5R' },
        values: { section: 'Bill No. 2: Substructure', amount: '5160000.00' },
      })
    }))

  it('fixes a section’s phase once, a typed rate, and refuses a stale fix', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const jobId = await stage(w.client, w.vg.id)
      await w.client.projects.boqImport.check({ jobId })
      const section = await w.client.projects.boqImport.fixSection({
        jobId,
        section: 'Bill No. 9: Sundries',
        phase: 'superstructure',
      })
      expect(section).toMatchObject({ ready: 3, needsFix: 1, newMaterials: 1 })
      await expect(
        w.client.projects.boqImport.fixRow({
          jobId,
          rowNumber: 13,
          expectedVersion: 1,
          set: { rate: '9800' },
        }),
      ).rejects.toMatchObject({ data: { reason: 'stale' } })
      const fixed = await w.client.projects.boqImport.fixRow({
        jobId,
        rowNumber: 13,
        expectedVersion: 2,
        set: { rate: '9800' },
      })
      expect(fixed.row).toMatchObject({ status: 'ready', values: { amount: '5880000.00' } })
      expect(fixed.counts).toMatchObject({ ready: 4, needsFix: 0, total: '19040000.00' })
      const skipped = await w.client.projects.boqImport.fixRow({
        jobId,
        rowNumber: 12,
        expectedVersion: 2,
        set: { skip: true },
      })
      expect(skipped.counts).toMatchObject({ ready: 3, skipped: 1, newMaterials: 0 })
    }))
})

describe('importing', () => {
  it('refuses while rows need fixing, then imports in one go with one audit event', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const hand = await ran(
        w.client.projects.boq.addItem(itemInput(w.vg, { description: 'By hand' })),
      )
      const jobId = await stage(w.client, w.vg.id)
      await expect(w.client.projects.boqImport.commit({ jobId })).rejects.toMatchObject({
        data: { reason: 'rows_need_fixing' },
        message: '1 row still needs fixing.',
      })
      // A fresh start replaces the refused job (it's discarded).
      const { job, summary } = await imported(w)
      expect(job).toMatchObject({
        status: 'imported',
        itemCount: 4,
        total: '19040000.00',
        canUndo: true,
        editedSince: 0,
      })
      expect(summary.total).toBe('177280000.00')
      // Items in file order, after the phase's existing ones; the new material created once.
      const superstructure = await w.client.projects.boq.list({
        projectId: w.vg.id,
        phaseId: w.vg.phaseOf('superstructure').id,
      })
      expect(superstructure.items.map((i) => i.description)).toEqual([
        'By hand',
        'Blockwork 9 inch',
        'Formwork to slabs',
      ])
      expect(superstructure.items[1]?.material?.name).toBe('Sandcrete blocks 9″')
      expect(hand.item.id).toBe(superstructure.items[0]?.id)
      await checkBudgetsNow(tx)
      const events = await tx
        .select({ action: auditEvents.action, metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'projects.boq.imported'),
          ),
        )
      expect(events).toEqual([
        {
          action: 'projects.boq.imported',
          metadata: expect.objectContaining({ items: 4, materialsCreated: 1 }),
        },
      ])
      await expect(w.client.projects.boqImport.commit({ jobId: job.id })).rejects.toMatchObject({
        data: { reason: 'job_not_staged' },
      })
    }))

  it('reweights the project’s stored % with the new budgets', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      await imported(w)
      const p = await w.client.projects.get({ id: w.vg.id })
      expect(p.costs).toMatchObject({ budget: '19040000.00', weightedBy: 'budget' })
    }))

  it('keeps a staged job to its creator: anyone else gets NOT_FOUND', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const jobId = await stage(w.client, w.vg.id)
      const owner = w.as(w.org.owner)
      for (const call of [
        () => owner.projects.boqImport.check({ jobId }),
        () => owner.projects.boqImport.rows({ jobId }),
        () => owner.projects.boqImport.commit({ jobId }),
        () => owner.projects.boqImport.discard({ jobId }),
        () =>
          owner.projects.boqImport.addRows({
            jobId,
            rows: [{ rowNumber: 99, cells: { description: 'x' } }],
          }),
      ]) {
        await expect(call()).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      expect((await owner.projects.boqImport.list({ projectId: w.vg.id })).total).toBe(0)
      expect((await w.client.projects.boqImport.list({ projectId: w.vg.id })).total).toBe(1)
    }))

  it('discards: Cancel, a new start on the project, and 24 hours unused', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const first = await stage(w.client, w.vg.id)
      const second = await stage(w.client, w.vg.id)
      const status = async (id: string) =>
        (await tx.select().from(importJobs).where(eq(importJobs.id, id)))[0]?.status
      expect(await status(first)).toBe('discarded')
      expect(await w.client.projects.boqImport.discard({ jobId: second })).toEqual({ ok: true })
      expect(await w.client.projects.boqImport.discard({ jobId: second })).toEqual({ ok: true })
      expect(await status(second)).toBe('discarded')
      expect(await tx.select().from(importJobRows).where(eq(importJobRows.jobId, second))).toEqual(
        [],
      )
      const third = await stage(w.as(w.org.owner), w.pv.id)
      const later = new Date(Date.now() + 25 * 3_600_000)
      await startBoqImport(
        await w.ctxOf(w.kunle.user),
        {
          projectId: w.vg.id,
          fileName: 'VG2.xlsx',
          fileBytes: 1,
          fileSha256: SHA,
          headerRow: 1,
          mapping: MAPPING,
          rowCount: 1,
        },
        later,
      )
      expect(await status(third)).toBe('discarded')
    }))

  it('needs Excel import as well: without it every import call is NOT_FOUND, the BoQ still works', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      await setOverride(tx, w.org, { kind: 'release', key: 'platform.import', enabled: false })
      await expect(stage(w.client, w.vg.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(w.client.projects.boqImport.list({ projectId: w.vg.id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      expect((await ran(w.client.projects.boq.addItem(itemInput(w.vg)))).summary.itemCount).toBe(1)
    }))
})

describe('undo', () => {
  it('removes exactly the import’s items, edited ones too, keeping hand-added items and new materials', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const { job } = await imported(w)
      const [one] = await tx
        .select({ id: boqItems.id })
        .from(boqItems)
        .where(eq(boqItems.importJobId, job.id))
        .limit(1)
      await w.client.projects.boq.updateItem({
        id: one?.id ?? '',
        expectedVersion: 1,
        quantity: '1',
      })
      await createBoqItem(tx, w.org, w.vg, { description: 'Added by hand', sortOrder: 99 })
      const listed = await w.client.projects.boqImport.list({ projectId: w.vg.id })
      expect(listed.items[0]).toMatchObject({ editedSince: 1, canUndo: true })
      const undone = await w.client.projects.boqImport.undo({ jobId: job.id })
      expect(undone.job).toMatchObject({ status: 'undone', itemCount: 0, canUndo: false })
      expect(undone.summary).toMatchObject({ itemCount: 1, total: '860000.00' })
      expect(
        await tx.select().from(materials).where(eq(materials.name, 'Sandcrete blocks 9″')),
      ).toHaveLength(1)
      await checkBudgetsNow(tx)
      await expect(w.client.projects.boqImport.undo({ jobId: job.id })).rejects.toMatchObject({
        data: { reason: 'already_undone' },
      })
      const [event] = await tx
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'projects.boq.import_undone'),
          ),
        )
      expect(event?.metadata).toMatchObject({ items: 4, editedSince: 1 })
    }))

  it('refuses after 7 days, naming the date', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const ctx = await w.ctxOf(w.kunle.user)
      const jobId = await stage(w.client, w.vg.id, [
        { description: 'Bill No. 2: Substructure' },
        { description: 'Excavation', unit: 'm³', quantity: '1', rate: '1' },
      ])
      const at = new Date('2026-11-25T10:00:00Z')
      await commitBoqImport(ctx, { jobId }, at)
      await expect(
        undoBoqImport(ctx, { jobId }, new Date(at.getTime() + 7 * DAY + 1000)),
      ).rejects.toMatchObject({
        data: { reason: 'undo_expired' },
        message: 'Undo was available until 2 Dec 2026.',
      })
      expect(
        (await undoBoqImport(ctx, { jobId }, new Date(at.getTime() + 7 * DAY))).job.status,
      ).toBe('undone')
    }))

  it('needs Projects edit', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const { job } = await imported(w)
      await expect(
        w.as(w.viewer.user).projects.boqImport.undo({ jobId: job.id }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
      expect(
        (await w.as(w.viewer.user).projects.boqImport.list({ projectId: w.vg.id })).items[0],
      ).toMatchObject({ canUndo: false })
    }))
})
