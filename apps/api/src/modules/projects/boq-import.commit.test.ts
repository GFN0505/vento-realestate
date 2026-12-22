import { MAX_BOQ_ITEMS } from '@vento/shared'
import { and, asc, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import {
  auditEvents,
  boqItems,
  importJobRows,
  importJobs,
  materials,
  projectPhases,
  projects,
} from '@/db/schema'
import { withRollback } from '@/test/db'
import { archiveEntityRow, createBoqItem, createMaterial } from '@/test/factories'
import { commitBoqImport } from './boq-import.service'
import { SAMPLE, stage } from './boq-import.test-world'
import { checkBudgetsNow, costsWorld } from './costs.test-world'

// Import (decision 0033): one transaction, all or nothing, with budgets and progress refreshed.
// Clocks are passed in; nothing here depends on the time of day.

const AT = new Date('2026-12-01T09:00:00Z')

const BILL = { description: 'Bill No. 3: Frame' }
const line = (description: string, quantity: string, rate: string, extra = {}) => ({
  description,
  unit: 'm',
  quantity,
  rate,
  ...extra,
})

type World = Awaited<ReturnType<typeof costsWorld>>

async function eventsOf(w: World, action: string) {
  return w.tx
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.organizationId, w.org.id), eq(auditEvents.action, action)))
}

async function itemsOf(w: World, projectId = w.vg.id) {
  return w.tx
    .select()
    .from(boqItems)
    .where(eq(boqItems.projectId, projectId))
    .orderBy(asc(boqItems.phaseId), asc(boqItems.sortOrder))
}

async function readyJob(w: World, cells: Parameters<typeof stage>[2]) {
  const jobId = await stage(w.client, w.vg.id, cells)
  await w.client.projects.boqImport.check({ jobId })
  return jobId
}

describe('all or nothing', () => {
  it('refuses an import that would pass 10,000 items and writes nothing: no items, no materials, no audit, still staged', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      await tx.execute(sql`insert into boq_items (organization_id, project_id, phase_id,
          description, unit, quantity, rate, amount, sort_order, created_by_user_id)
        select ${w.org.id}, ${w.vg.id}, ${w.vg.phaseOf('handover').id}, 'Provisional sum', 'sum',
          1, 0, 0, n, ${w.org.owner.id}
        from generate_series(1, ${MAX_BOQ_ITEMS - 1}) n`)
      const jobId = await readyJob(w, [
        BILL,
        line('Rebar', '1', '10', { material: 'Rebar 16mm' }),
        line('Binding wire', '1', '10'),
      ])
      await expect(
        commitBoqImport(await w.ctxOf(w.kunle.user), { jobId }, AT),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'too_many_items' } })
      const [count] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(boqItems)
        .where(eq(boqItems.projectId, w.vg.id))
      expect(count?.n).toBe(MAX_BOQ_ITEMS - 1)
      expect(await tx.select().from(materials).where(eq(materials.name, 'Rebar 16mm'))).toEqual([])
      expect(await eventsOf(w, 'projects.boq.imported')).toEqual([])
      const [job] = await tx.select().from(importJobs).where(eq(importJobs.id, jobId))
      expect(job).toMatchObject({ status: 'staged', importedAt: null })
    }))

  it('accepts an import that lands exactly on 10,000 items', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      await tx.execute(sql`insert into boq_items (organization_id, project_id, phase_id,
          description, unit, quantity, rate, amount, sort_order, created_by_user_id)
        select ${w.org.id}, ${w.vg.id}, ${w.vg.phaseOf('handover').id}, 'Provisional sum', 'sum',
          1, 0, 0, n, ${w.org.owner.id}
        from generate_series(1, ${MAX_BOQ_ITEMS - 1}) n`)
      const jobId = await readyJob(w, [BILL, line('Last item', '1', '10')])
      const { summary } = await commitBoqImport(await w.ctxOf(w.kunle.user), { jobId }, AT)
      expect(summary.itemCount).toBe(MAX_BOQ_ITEMS)
      await checkBudgetsNow(tx)
    }))

  it('refuses when the project was archived after the preview, and when its company was', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const jobId = await readyJob(w, [BILL, line('Columns', '2', '500')])
      await tx.update(projects).set({ archivedAt: AT }).where(eq(projects.id, w.vg.id))
      await expect(
        commitBoqImport(await w.ctxOf(w.kunle.user), { jobId }, AT),
      ).rejects.toMatchObject({ data: { reason: 'project_archived' } })
      await tx.update(projects).set({ archivedAt: null }).where(eq(projects.id, w.vg.id))
      await archiveEntityRow(tx, w.victoria, w.org.owner)
      await expect(
        commitBoqImport(await w.ctxOf(w.kunle.user), { jobId }, AT),
      ).rejects.toMatchObject({ data: { reason: 'entity_archived' } })
      expect(await itemsOf(w)).toEqual([])
      expect(await eventsOf(w, 'projects.boq.imported')).toEqual([])
    }))

  it('refuses rows missing from a half-sent file and a row that needs fixing, changing nothing', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const { jobId: half } = await w.client.projects.boqImport.start({
        projectId: w.vg.id,
        fileName: 'half.xlsx',
        fileBytes: 1,
        fileSha256: 'b'.repeat(64),
        headerRow: 1,
        mapping: { description: 'B', amount: 'F' },
        rowCount: 5,
      })
      await expect(w.client.projects.boqImport.commit({ jobId: half })).rejects.toMatchObject({
        data: { reason: 'rows_missing' },
      })
      const fix = await readyJob(w, [
        { description: 'Bill No. 9: Sundries' },
        line('Mystery', '1', '5'),
      ])
      await expect(w.client.projects.boqImport.commit({ jobId: fix })).rejects.toMatchObject({
        data: { reason: 'rows_need_fixing' },
        message: '1 row still needs fixing.',
      })
      expect(await itemsOf(w)).toEqual([])
    }))

  it('refuses a row whose chosen material was archived after the preview', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const rebar = await createMaterial(tx, w.org, { name: 'Rebar 16mm', unit: 'm' })
      const jobId = await readyJob(w, [BILL, line('Rebar', '2', '500')])
      await w.client.projects.boqImport.fixRow({
        jobId,
        rowNumber: 8,
        expectedVersion: 1,
        set: { material: { id: rebar.id } },
      })
      await w.client.projects.materials.archive({ id: rebar.id })
      await expect(w.client.projects.boqImport.commit({ jobId })).rejects.toMatchObject({
        data: { reason: 'rows_need_fixing' },
      })
      expect(await itemsOf(w)).toEqual([])
    }))
})

describe('what an import writes', () => {
  it('records the injected time, a 7-day Undo window, and exactly one audit event', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const jobId = await readyJob(w, [BILL, line('Columns', '2', '500')])
      const { job } = await commitBoqImport(await w.ctxOf(w.kunle.user), { jobId }, AT)
      expect(job).toMatchObject({
        status: 'imported',
        importedAt: '2026-12-01T09:00:00.000Z',
        undoUntil: '2026-12-08T09:00:00.000Z',
        itemCount: 1,
        total: '1000.00',
        importedBy: { name: 'Kunle Ojo' },
      })
      const events = await eventsOf(w, 'projects.boq.imported')
      expect(events).toHaveLength(1)
      expect(events[0]?.metadata).toMatchObject({ items: 1, materialsCreated: 0, total: '1000.00' })
    }))

  it('adds items in file order after the phase’s existing ones, each phase counting on its own', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      await createBoqItem(tx, w.org, w.vg, {
        phase: 'superstructure',
        sortOrder: 5,
        description: 'Existing item',
      })
      const jobId = await readyJob(w, [
        BILL,
        line('Beam B1', '1', '10'),
        line('Beam B2', '1', '10'),
        { description: 'Bill No. 5: Roofing' },
        line('Rafters', '1', '10'),
        { description: 'Bill No. 3: Frame (continued)' },
        line('Beam B3', '1', '10'),
      ])
      await commitBoqImport(await w.ctxOf(w.kunle.user), { jobId }, AT)
      const rows = await itemsOf(w)
      const order = (phase: 'superstructure' | 'roofing') =>
        rows
          .filter((r) => r.phaseId === w.vg.phaseOf(phase).id)
          .map((r) => [r.description, r.sortOrder])
      expect(order('superstructure')).toEqual([
        ['Existing item', 5],
        ['Beam B1', 6],
        ['Beam B2', 7],
        ['Beam B3', 8],
      ])
      expect(order('roofing')).toEqual([['Rafters', 1]])
    }))

  it('leaves out skipped rows and counts them in the summary', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const jobId = await readyJob(w, [
        BILL,
        line('Keep me', '1', '10'),
        line('Skip me', '1', '99'),
      ])
      await w.client.projects.boqImport.fixRow({
        jobId,
        rowNumber: 9,
        expectedVersion: 1,
        set: { skip: true },
      })
      await commitBoqImport(await w.ctxOf(w.kunle.user), { jobId }, AT)
      expect((await itemsOf(w)).map((r) => r.description)).toEqual(['Keep me'])
      const [job] = await tx.select().from(importJobs).where(eq(importJobs.id, jobId))
      expect(job?.summary).toMatchObject({
        items: 1,
        skipped: 1,
        total: '10.00',
        fileTotal: '10.00',
      })
    }))

  it('imports a lump sum, a rate worked from an amount, and leaves a unit-mismatched material unlinked', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const jobId = await readyJob(w, [
        BILL,
        { description: 'Provisional sum for testing', amount: '₦2,500,000' },
        { description: 'Gravel', unit: 'm³', quantity: '3', amount: '10' },
        {
          description: 'Cement by weight',
          unit: 'tonne',
          quantity: '2',
          rate: '172,000',
          material: 'Cement 42.5R',
        },
        {
          description: 'Cement by bag',
          unit: 'bag',
          quantity: '10',
          rate: '8,600',
          material: 'cement 42.5r',
        },
      ])
      await commitBoqImport(await w.ctxOf(w.kunle.user), { jobId }, AT)
      const rows = await itemsOf(w)
      const by = (d: string) => rows.find((r) => r.description === d)
      expect(by('Provisional sum for testing')).toMatchObject({
        unit: 'sum',
        quantity: '1.000',
        rate: '2500000.00',
        amount: '2500000.00',
      })
      expect(by('Gravel')).toMatchObject({ rate: '3.33', amount: '9.99' })
      expect(by('Cement by weight')?.materialId).toBeNull()
      expect(by('Cement by bag')?.materialId).toBe(w.cement.id)
      expect(
        await tx.select().from(materials).where(eq(materials.name, 'Cement 42.5R')),
      ).toHaveLength(1)
    }))

  it('creates one material for a name used on many rows, whatever its case, in the Other group', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const jobId = await readyJob(w, [
        BILL,
        line('Rebar A', '1', '10', { material: 'Rebar 16mm' }),
        line('Rebar B', '1', '10', { material: 'REBAR 16MM' }),
      ])
      const { summary } = await commitBoqImport(await w.ctxOf(w.kunle.user), { jobId }, AT)
      expect(summary.itemCount).toBe(2)
      const made = await tx.select().from(materials).where(eq(materials.name, 'Rebar 16mm'))
      expect(made).toHaveLength(1)
      expect(made[0]).toMatchObject({ unit: 'm', group: 'other' })
      expect((await itemsOf(w)).map((r) => r.materialId)).toEqual([made[0]?.id, made[0]?.id])
      expect(await eventsOf(w, 'projects.material.created')).toHaveLength(1)
    }))

  it('links a material someone created after the preview instead of making a second', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const jobId = await readyJob(w, [BILL, line('Rebar', '1', '10', { material: 'Rebar 16mm' })])
      const theirs = await createMaterial(tx, w.org, { name: 'Rebar 16mm', unit: 'm' })
      await commitBoqImport(await w.ctxOf(w.kunle.user), { jobId }, AT)
      expect(
        await tx.select().from(materials).where(eq(materials.name, 'Rebar 16mm')),
      ).toHaveLength(1)
      expect((await itemsOf(w))[0]?.materialId).toBe(theirs.id)
    }))

  it('leaves existing materials untouched when a limited member imports', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const before = (await tx.select().from(materials).where(eq(materials.id, w.cement.id)))[0]
      const halima = w.as(w.halima.user)
      const jobId = await stage(halima, w.vg.id, [
        BILL,
        line('Cement by bag', '10', '8600', { unit: 'bag', material: 'Cement 42.5R' }),
        line('Cement by tonne', '1', '172000', { unit: 'tonne', material: 'Cement 42.5R' }),
      ])
      await halima.projects.boqImport.check({ jobId })
      await halima.projects.boqImport.commit({ jobId })
      const after = (await tx.select().from(materials).where(eq(materials.id, w.cement.id)))[0]
      expect(after).toEqual(before)
    }))
})

describe('totals and refreshed numbers', () => {
  it('keeps every phase budget, the file total and a SQL sum equal to the kobo over 1,200 half-kobo lines', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const lines = Array.from({ length: 1_200 }, (_, i) =>
        line(
          `Line ${i + 1}`,
          `${(i % 7) + 1}.${(i % 9) + 1}25`,
          `${100 + (i % 13)}.${(i % 9) + 1}5`,
        ),
      )
      const cells = [
        { description: 'Bill No. 3: Frame' },
        ...lines.slice(0, 600),
        { description: 'Bill No. 5: Roofing' },
        ...lines.slice(600),
      ]
      const jobId = await readyJob(w, cells)
      const counts = await w.client.projects.boqImport.check({ jobId })
      const { summary } = await commitBoqImport(await w.ctxOf(w.kunle.user), { jobId }, AT)
      const [sum] = await tx
        .select({ total: sql<string>`sum(${boqItems.amount})::numeric(14,2)::text` })
        .from(boqItems)
        .where(eq(boqItems.projectId, w.vg.id))
      expect(summary.total).toBe(sum?.total)
      expect(summary.total).toBe(counts.total)
      expect(summary.itemCount).toBe(1_200)
      await checkBudgetsNow(tx)
      const phases = await tx
        .select({ budget: projectPhases.budget })
        .from(projectPhases)
        .where(eq(projectPhases.projectId, w.vg.id))
      const budgets = phases.reduce((t, p) => t + Math.round(Number(p.budget) * 100), 0)
      expect(budgets).toBe(Math.round(Number(sum?.total) * 100))
    }))

  it(
    'imports a full 5,000-row file in one go',
    () =>
      withRollback(async (tx) => {
        const w = await costsWorld(tx)
        const cells = [
          { description: 'Bill No. 3: Frame' },
          ...Array.from({ length: 4_999 }, (_, i) => line(`Item ${i + 1}`, '2', '1,000.50')),
        ]
        const jobId = await readyJob(w, cells)
        const { summary } = await commitBoqImport(await w.ctxOf(w.kunle.user), { jobId }, AT)
        expect(summary.itemCount).toBe(4_999)
        expect(summary.total).toBe('10002999.00')
        await checkBudgetsNow(tx)
      }),
    60_000,
  )

  it('keeps the file’s own total beside Vento’s when the file’s amounts disagree', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const jobId = await readyJob(w, [
        BILL,
        line('Cement', '10', '100', { amount: '1,500' }),
        line('Sand', '10', '100', { amount: '1,000.50' }),
      ])
      const { job } = await commitBoqImport(await w.ctxOf(w.kunle.user), { jobId }, AT)
      expect(job.total).toBe('2000.00')
      const [row] = await tx.select().from(importJobs).where(eq(importJobs.id, jobId))
      expect(row?.summary).toMatchObject({ total: '2000.00', fileTotal: '2500.50' })
    }))

  it('weights the project’s stored % by the imported budgets', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      expect((await w.client.projects.get({ id: w.vg.id })).costs?.weightedBy).not.toBe('budget')
      const jobId = await readyJob(w, SAMPLE.slice(0, 3))
      await w.client.projects.boqImport.fixSection({
        jobId,
        section: 'Bill No. 2: Substructure',
        phase: 'substructure',
      })
      await w.client.projects.boqImport.commit({ jobId })
      const p = await w.client.projects.get({ id: w.vg.id })
      expect(p.costs).toMatchObject({ budget: '6560000.00', weightedBy: 'budget' })
    }))

  it('keeps rows after Import for the history, and a second Import is refused', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const jobId = await readyJob(w, [BILL, line('Columns', '2', '500')])
      await w.client.projects.boqImport.commit({ jobId })
      expect(
        await tx.select().from(importJobRows).where(eq(importJobRows.jobId, jobId)),
      ).toHaveLength(2)
      await expect(w.client.projects.boqImport.commit({ jobId })).rejects.toMatchObject({
        data: { reason: 'job_not_staged' },
      })
      expect(await itemsOf(w)).toHaveLength(1)
    }))
})
