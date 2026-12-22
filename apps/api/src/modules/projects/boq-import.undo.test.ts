import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, boqItems, importJobRows, importJobs, materials, projects } from '@/db/schema'
import { withRollback } from '@/test/db'
import { archiveEntityRow, createBoqItem, createMember } from '@/test/factories'
import {
  commitBoqImport,
  listBoqImports,
  startBoqImport,
  undoBoqImport,
} from './boq-import.service'
import { stage } from './boq-import.test-world'
import { checkBudgetsNow, costsWorld } from './costs.test-world'

// Undo (owner question 12): within 7 days, exactly the import's items, edited ones included.
// Every clock is an argument, so no assertion depends on the time of day in Lagos.

const DAY = 86_400_000
const AT = new Date('2026-11-25T10:00:00Z')

const file = (tag: string) => [
  { description: 'Bill No. 3: Frame' },
  { description: `${tag} columns`, unit: 'nr', quantity: '10', rate: '1,000' },
  { description: 'Bill No. 5: Roofing' },
  { description: `${tag} sheets`, unit: 'm²', quantity: '10', rate: '2,000' },
]

type World = Awaited<ReturnType<typeof costsWorld>>

async function importFile(w: World, tag: string, at = AT) {
  const jobId = await stage(w.client, w.vg.id, file(tag), { fileName: `${tag}.xlsx` })
  await w.client.projects.boqImport.check({ jobId })
  const ctx = await w.ctxOf(w.kunle.user)
  return { jobId, ctx, ...(await commitBoqImport(ctx, { jobId }, at)) }
}

const itemsOf = (w: World) => w.tx.select().from(boqItems).where(eq(boqItems.projectId, w.vg.id))

describe('what Undo removes', () => {
  it('removes only its own import when two imports are on the project, and leaves the other’s budgets', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const first = await importFile(w, 'First')
      const second = await importFile(w, 'Second')
      const undone = await undoBoqImport(first.ctx, { jobId: first.jobId }, AT)
      expect((await itemsOf(w)).map((i) => i.description).sort()).toEqual([
        'Second columns',
        'Second sheets',
      ])
      expect(undone.summary.total).toBe('30000.00')
      await checkBudgetsNow(tx)
      expect(
        (await w.client.projects.boqImport.list({ projectId: w.vg.id })).items.map((j) => [
          j.fileName,
          j.status,
          j.itemCount,
        ]),
      ).toEqual([
        ['Second.xlsx', 'imported', 2],
        ['First.xlsx', 'undone', 0],
      ])
      expect(second.job.status).toBe('imported')
    }))

  it('removes an item that was moved to another phase, and refreshes both phases’ budgets', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const { jobId, ctx } = await importFile(w, 'First')
      const [columns] = await tx
        .select()
        .from(boqItems)
        .where(and(eq(boqItems.importJobId, jobId), eq(boqItems.description, 'First columns')))
      await w.client.projects.boq.updateItem({
        id: columns?.id ?? '',
        expectedVersion: 1,
        phaseId: w.vg.phaseOf('handover').id,
        rate: '5000',
      })
      const undone = await undoBoqImport(ctx, { jobId }, AT)
      expect(await itemsOf(w)).toEqual([])
      expect(undone.summary).toMatchObject({ itemCount: 0, total: '0.00' })
      await checkBudgetsNow(tx)
    }))

  it('reports how many items were edited since, in the list and in the audit event', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const { jobId, ctx } = await importFile(w, 'First')
      const rows = await tx.select().from(boqItems).where(eq(boqItems.importJobId, jobId))
      for (const row of rows) {
        await w.client.projects.boq.updateItem({ id: row.id, expectedVersion: 1, quantity: '1' })
      }
      const listed = await w.client.projects.boqImport.list({ projectId: w.vg.id })
      expect(listed.items[0]).toMatchObject({ editedSince: 2, itemCount: 2 })
      await undoBoqImport(ctx, { jobId }, AT)
      const [event] = await tx
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'projects.boq.import_undone'),
          ),
        )
      expect(event?.metadata).toMatchObject({ items: 2, editedSince: 2 })
    }))

  it('keeps hand-added items, the original budget and the materials the import created, and keeps the rows for history', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const jobId = await stage(w.client, w.vg.id, [
        { description: 'Bill No. 3: Frame' },
        {
          description: 'Rebar',
          unit: 'm',
          quantity: '1',
          rate: '10',
          material: 'Rebar 16mm',
        },
      ])
      await w.client.projects.boqImport.check({ jobId })
      const ctx = await w.ctxOf(w.kunle.user)
      await commitBoqImport(ctx, { jobId }, AT)
      await createBoqItem(tx, w.org, w.vg, { description: 'By hand' })
      await undoBoqImport(ctx, { jobId }, AT)
      expect((await itemsOf(w)).map((i) => i.description)).toEqual(['By hand'])
      expect(
        await tx.select().from(materials).where(eq(materials.name, 'Rebar 16mm')),
      ).toHaveLength(1)
      expect(
        await tx.select().from(importJobRows).where(eq(importJobRows.jobId, jobId)),
      ).toHaveLength(2)
    }))

  it('lets the same file be imported again after an Undo', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const first = await importFile(w, 'Again')
      await undoBoqImport(first.ctx, { jobId: first.jobId }, AT)
      const again = await importFile(w, 'Again')
      expect(again.summary.itemCount).toBe(2)
      expect(await itemsOf(w)).toHaveLength(2)
    }))

  it('lets someone other than the importer undo it, and stamps who did', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const { jobId } = await importFile(w, 'First')
      const lead = await createMember(tx, w.org, { role: 'project_manager', name: 'Ada Eze' })
      const { job } = await undoBoqImport(await w.ctxOf(lead.user), { jobId }, AT)
      expect(job).toMatchObject({ status: 'undone', undoneBy: { name: 'Ada Eze' } })
    }))
})

describe('when Undo is allowed', () => {
  it('allows Undo up to the moment 7 days after the import and refuses a millisecond later', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const { jobId, ctx } = await importFile(w, 'First')
      await expect(
        undoBoqImport(ctx, { jobId }, new Date(AT.getTime() + 7 * DAY + 1)),
      ).rejects.toMatchObject({ data: { reason: 'undo_expired' } })
      expect(await itemsOf(w)).toHaveLength(2)
      const { job } = await undoBoqImport(ctx, { jobId }, new Date(AT.getTime() + 7 * DAY))
      expect(job.status).toBe('undone')
    }))

  it('names the expiry day in Lagos time, so a late-evening UTC import expires the next Lagos day', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const late = new Date('2026-11-25T23:30:00Z')
      const { jobId, ctx } = await importFile(w, 'First', late)
      await expect(
        undoBoqImport(ctx, { jobId }, new Date(late.getTime() + 8 * DAY)),
      ).rejects.toMatchObject({ message: 'Undo was available until 3 Dec 2026.' })
    }))

  it('shows canUndo true until the window closes and false after, from the clock it is given', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const { ctx } = await importFile(w, 'First')
      const listAt = async (at: Date) =>
        (await listBoqImports(ctx, { projectId: w.vg.id, page: 1, pageSize: 10 }, at)).items[0]
      expect((await listAt(new Date(AT.getTime() + 7 * DAY)))?.canUndo).toBe(true)
      const closed = await listAt(new Date(AT.getTime() + 7 * DAY + 1))
      expect(closed).toMatchObject({ canUndo: false, undoUntil: '2026-12-02T10:00:00.000Z' })
    }))

  it('refuses a second Undo naming the day, and a staged or cancelled job is NOT_FOUND', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const { jobId, ctx } = await importFile(w, 'First')
      await undoBoqImport(ctx, { jobId }, new Date('2026-11-26T08:00:00Z'))
      await expect(undoBoqImport(ctx, { jobId }, AT)).rejects.toMatchObject({
        data: { reason: 'already_undone' },
        message: 'This import was undone on 26 Nov 2026.',
      })
      const staged = await stage(w.client, w.vg.id, file('Staged'))
      await expect(undoBoqImport(ctx, { jobId: staged }, AT)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await w.client.projects.boqImport.discard({ jobId: staged })
      await expect(undoBoqImport(ctx, { jobId: staged }, AT)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))

  it('refuses Undo on an archived project or company and removes nothing', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const { jobId, ctx } = await importFile(w, 'First')
      await tx.update(projects).set({ archivedAt: AT }).where(eq(projects.id, w.vg.id))
      await expect(undoBoqImport(ctx, { jobId }, AT)).rejects.toMatchObject({
        data: { reason: 'project_archived' },
      })
      const listed = await listBoqImports(ctx, { projectId: w.vg.id, page: 1, pageSize: 5 }, AT)
      expect(listed.items[0]).toMatchObject({ canUndo: false })
      await tx.update(projects).set({ archivedAt: null }).where(eq(projects.id, w.vg.id))
      await archiveEntityRow(tx, w.victoria, w.org.owner)
      await expect(undoBoqImport(ctx, { jobId }, AT)).rejects.toMatchObject({
        data: { reason: 'entity_archived' },
      })
      expect(await itemsOf(w)).toHaveLength(2)
      const [job] = await tx.select().from(importJobs).where(eq(importJobs.id, jobId))
      expect(job?.status).toBe('imported')
    }))

  it('refuses Funmi (limited to Parkview) Undo on Victoria Gardens, and a viewer', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const { jobId } = await importFile(w, 'First')
      await expect(w.as(w.funmi.user).projects.boqImport.undo({ jobId })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(w.as(w.viewer.user).projects.boqImport.undo({ jobId })).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
      expect(await itemsOf(w)).toHaveLength(2)
    }))

  it('leaves an imported job alone when someone starts a month later', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const { jobId, ctx } = await importFile(w, 'First')
      await startBoqImport(
        ctx,
        {
          projectId: w.vg.id,
          fileName: 'next.xlsx',
          fileBytes: 1,
          fileSha256: 'c'.repeat(64),
          headerRow: 1,
          mapping: { description: 'A', amount: 'B' },
          rowCount: 1,
        },
        new Date(AT.getTime() + 30 * DAY),
      )
      const [job] = await tx.select().from(importJobs).where(eq(importJobs.id, jobId))
      expect(job?.status).toBe('imported')
      expect(await itemsOf(w)).toHaveLength(2)
    }))
})
