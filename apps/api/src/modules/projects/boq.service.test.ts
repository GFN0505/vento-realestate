import { MAX_BOQ_ITEMS } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, boqItems, projectAreas, projectPhases, projects } from '@/db/schema'
import { withRollback } from '@/test/db'
import {
  archiveEntityRow,
  createBoqItem,
  createMaterial,
  createProject,
  createRate,
} from '@/test/factories'
import { addItemAs, checkBudgetsNow, costsWorld, itemInput, ran } from './costs.test-world'

describe('BoQ items', () => {
  it('adds an item with its amount, the phase budget and the summary, and audits it', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const { item, summary } = await ran(
        w.client.projects.boq.addItem(
          itemInput(w.vg, { materialId: w.cement.id, itemRef: '2.1.3' }),
        ),
      )
      expect(item).toMatchObject({
        quantity: '18400.000',
        rate: '8600.00',
        amount: '158240000.00',
        itemRef: '2.1.3',
        // 1,200 ÷ 8,600 = 13.95…%.
        material: { name: 'Cement 42.5R', latest: { rate: '9800.00' }, changePercent: '14.0' },
        version: 1,
      })
      expect(summary).toMatchObject({
        total: '158240000.00',
        originalTotal: null,
        itemCount: 1,
        atTodayRates: '22080000.00',
      })
      expect(summary.phases.find((p) => p.phase === 'superstructure')).toMatchObject({
        budget: '158240000.00',
        itemCount: 1,
      })
      await checkBudgetsNow(tx)
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'projects.boq.item_changed'),
          ),
        )
      expect(event).toMatchObject({
        targetType: 'project',
        targetId: w.vg.id,
        after: { description: 'Cement 42.5R for blockwork', phase: 'Superstructure' },
        metadata: { change: 'added', itemId: item.id },
      })
    }))

  it('reweights the stored % without moving plan_version, so an open progress save still lands', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const before = await w.client.projects.get({ id: w.vg.id })
      // All the budget in superstructure: the project % follows it alone.
      await ran(w.client.projects.boq.addItem(itemInput(w.vg)))
      const after = await w.client.projects.get({ id: w.vg.id })
      expect(after.planVersion).toBe(before.planVersion)
      expect(after.costs).toMatchObject({ weightedBy: 'budget', budget: '158240000.00' })
      expect(after.costs?.unweightedPhases).toContain('handover')
      const saved = await w.client.projects.progress.update({
        projectId: w.vg.id,
        expectedPlanVersion: before.planVersion,
        phases: [{ phaseId: w.vg.phaseOf('superstructure').id, percent: 50 }],
      })
      expect(saved.project.progressPercent).toBe('50.00')
    }))

  it('edits, moves and removes an item, refreshing both phases, with Undo data', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const { item } = await ran(w.client.projects.boq.addItem(itemInput(w.vg)))
      const moved = await w.client.projects.boq.updateItem({
        id: item.id,
        expectedVersion: 1,
        phaseId: w.vg.phaseOf('roofing').id,
        quantity: '100',
      })
      expect(moved.item).toMatchObject({ amount: '860000.00', version: 2 })
      const budgets = Object.fromEntries(moved.summary.phases.map((p) => [p.phase, p.budget]))
      expect(budgets).toMatchObject({ superstructure: '0.00', roofing: '860000.00' })
      const removed = await w.client.projects.boq.removeItem({ id: item.id, expectedVersion: 2 })
      expect(removed.summary.total).toBe('0.00')
      expect(removed.removed).toMatchObject({
        projectId: w.vg.id,
        phaseId: w.vg.phaseOf('roofing').id,
        quantity: '100.000',
        rate: '8600.00',
      })
      await checkBudgetsNow(tx)
      if (!removed.removed) throw new Error('The removal ran at once')
      const undone = await ran(w.client.projects.boq.addItem(removed.removed))
      expect(undone.summary.total).toBe('860000.00')
    }))

  it('names who saved the item when the version is stale', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const { item } = await ran(w.client.projects.boq.addItem(itemInput(w.vg)))
      await w
        .as(w.org.owner)
        .projects.boq.updateItem({ id: item.id, expectedVersion: 1, rate: '9000' })
      await expect(
        w.client.projects.boq.updateItem({ id: item.id, expectedVersion: 1, rate: '9100' }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'stale', changedByName: 'Olumide Bankole' },
        message:
          'Olumide Bankole changed this item a moment ago. Check the latest, then save again.',
      })
    }))

  it('refuses a material in another unit, or archived', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      await expect(
        w.client.projects.boq.addItem(itemInput(w.vg, { materialId: w.cement.id, unit: 'tonnes' })),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'unit_mismatch' },
        message: 'Cement 42.5R is priced per bag; this item is in tonnes.',
      })
      const old = await createMaterial(tx, w.org, { name: 'Old cement', archived: true })
      await expect(
        w.client.projects.boq.addItem(itemInput(w.vg, { materialId: old.id })),
      ).rejects.toMatchObject({ data: { reason: 'material_archived' } })
    }))

  it('keeps an unchanged link to a material archived since', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const { item } = await ran(
        w.client.projects.boq.addItem(itemInput(w.vg, { materialId: w.cement.id })),
      )
      await w.client.projects.materials.archive({ id: w.cement.id })
      const edited = await w.client.projects.boq.updateItem({
        id: item.id,
        expectedVersion: 1,
        description: 'Cement for blockwork, ground floor',
      })
      expect(edited.item.material?.id).toBe(w.cement.id)
    }))

  it("answers NOT_FOUND for another project's phase or area", () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const [area] = await tx
        .insert(projectAreas)
        .values({ organizationId: w.org.id, projectId: w.pv.id, name: 'Block D' })
        .returning()
      await expect(
        w.client.projects.boq.addItem(itemInput(w.vg, { areaId: area?.id })),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(
        w.client.projects.boq.addItem(itemInput(w.vg, { phaseId: w.pv.phaseOf('roofing').id })),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('refuses an area removed from the project with its own reason, naming it', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const [area] = await tx
        .insert(projectAreas)
        .values({
          organizationId: w.org.id,
          projectId: w.vg.id,
          name: 'Block D',
          archivedAt: new Date(),
        })
        .returning()
      await expect(
        w.client.projects.boq.addItem(itemInput(w.vg, { areaId: area?.id })),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'area_archived' },
        message: 'Block D was removed from this project. Choose another area.',
      })
    }))

  it('reads one item by id, wherever it sits in the BoQ', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const item = await createBoqItem(tx, w.org, w.vg, { description: 'Last of many' })
      await expect(w.client.projects.boq.getItem({ id: item.id })).resolves.toMatchObject({
        id: item.id,
        description: 'Last of many',
        phaseId: item.phaseId,
        version: 1,
      })
    }))

  it('refuses an amount too large to store', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      await createBoqItem(tx, w.org, w.vg, { quantity: '1', rate: '999999999999.00' })
      await expect(
        w.client.projects.boq.addItem(itemInput(w.vg, { quantity: '1', rate: '1000' })),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'amount_too_large' } })
    }))

  it(`stops at ${MAX_BOQ_ITEMS.toLocaleString('en-NG')} items on a project`, () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const phaseId = w.vg.phaseOf('handover').id
      await tx.execute(sql`insert into boq_items (organization_id, project_id, phase_id,
          description, unit, quantity, rate, amount, sort_order, created_by_user_id)
        select ${w.org.id}, ${w.vg.id}, ${phaseId}, 'Provisional sum', 'sum', 1, 0, 0, n,
          ${w.org.owner.id}
        from generate_series(1, ${MAX_BOQ_ITEMS}) n`)
      await expect(w.client.projects.boq.addItem(itemInput(w.vg))).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'too_many_items' },
      })
    }))

  it('refuses a write on an archived project or company', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const archived = await createProject(tx, w.org, {
        entityId: w.victoria.id,
        name: 'Old estate',
        archived: true,
      })
      await expect(w.client.projects.boq.addItem(itemInput(archived))).rejects.toMatchObject({
        data: { reason: 'project_archived' },
      })
      await archiveEntityRow(tx, w.parkview, w.org.owner)
      await expect(w.client.projects.boq.addItem(itemInput(w.pv))).rejects.toMatchObject({
        data: { reason: 'entity_archived' },
      })
    }))

  it('lists a page in phase order with the whole BoQ summary, filtered by phase and search', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      await addItemAs(w, w.kunle.user, itemInput(w.vg, { description: 'Blockwork 9 inch' }))
      await addItemAs(
        w,
        w.kunle.user,
        itemInput(w.vg, { phaseId: w.vg.phaseOf('site_prep').id, description: 'Site clearance' }),
      )
      const page = await w.client.projects.boq.list({ projectId: w.vg.id })
      expect(page.items.map((i) => i.description)).toEqual(['Site clearance', 'Blockwork 9 inch'])
      expect(page.summary.itemCount).toBe(2)
      const roof = await w.client.projects.boq.list({
        projectId: w.vg.id,
        phaseId: w.vg.phaseOf('roofing').id,
      })
      expect(roof).toMatchObject({ items: [], total: 0, summary: { itemCount: 2 } })
      expect(
        (await w.client.projects.boq.list({ projectId: w.vg.id, search: 'block' })).total,
      ).toBe(1)
    }))
})

describe('phases with a BoQ', () => {
  it('refuses to remove a phase with items, naming how many', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      await createBoqItem(tx, w.org, w.vg, { phase: 'handover' })
      const p = await w.client.projects.get({ id: w.vg.id })
      await expect(
        w.client.projects.phases.set({
          projectId: w.vg.id,
          expectedPlanVersion: p.planVersion,
          phases: p.phases
            .filter((ph) => ph.phase !== 'handover')
            .map((ph) => ({ phase: ph.phase })),
        }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'phase_in_use' },
        message: 'Handover has 1 BoQ item. Move or remove them first.',
      })
      const [phase] = await tx
        .select({ id: projectPhases.id })
        .from(projectPhases)
        .where(eq(projectPhases.id, w.vg.phaseOf('handover').id))
      expect(phase).toBeDefined()
      const [row] = await tx.select().from(boqItems).where(eq(boqItems.projectId, w.vg.id))
      expect(row?.phaseId).toBe(w.vg.phaseOf('handover').id)
      const [project] = await tx.select().from(projects).where(eq(projects.id, w.vg.id))
      expect(project?.planVersion).toBe(p.planVersion)
    }))
})

describe('figures past what a budget can hold', () => {
  it('shows at-today’s-rates above ₦999,999,999,999.99 without failing a read or a write', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const { item } = await ran(
        w.client.projects.boq.addItem(itemInput(w.vg, { materialId: w.cement.id })),
      )
      await createRate(tx, w.org, w.cement, { rate: '9800000000.00' })
      // (9,800,000,000 − 8,600) × 18,400.
      const list = await w.client.projects.boq.list({ projectId: w.vg.id })
      expect(list.summary.atTodayRates).toBe('180319841760000.00')
      const added = await ran(
        w.client.projects.boq.addItem(itemInput(w.vg, { materialId: w.cement.id, quantity: '1' })),
      )
      expect(added.summary.total).toBe('158248600.00')
      const edited = await w.client.projects.boq.updateItem({
        id: item.id,
        expectedVersion: 1,
        quantity: '18401',
      })
      expect(edited.item.amount).toBe('158248600.00')
      await w.client.projects.boq.removeItem({ id: added.item.id, expectedVersion: 1 })
      const m = await w.client.projects.materials.get({ id: w.cement.id })
      expect(m.effect[0]).toMatchObject({
        quantity: '18401.000',
        atTodayRates: '180329800000000.00',
      })
      await checkBudgetsNow(tx)
    }))

  it('sums quantities past numeric(14, 3) for a material’s effect: two 99,999,999,999 items at ₦0', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const water = await createMaterial(tx, w.org, { name: 'Borehole water', unit: 'litre' })
      await createRate(tx, w.org, water, { rate: '100.00' })
      const huge = itemInput(w.vg, {
        description: 'Water for curing',
        unit: 'litre',
        quantity: '99999999999',
        rate: '0',
        materialId: water.id,
      })
      await ran(w.client.projects.boq.addItem(huge))
      const second = await ran(w.client.projects.boq.addItem(huge))
      expect(second.summary).toMatchObject({
        total: '0.00',
        atTodayRates: '19999999999800.00',
      })
      const m = await w.client.projects.materials.get({ id: water.id })
      expect(m.effect).toEqual([
        expect.objectContaining({
          quantity: '199999999998.000',
          boqAmount: '0.00',
          atTodayRates: '19999999999800.00',
          difference: '19999999999800.00',
        }),
      ])
      expect((await w.client.projects.boq.list({ projectId: w.vg.id })).items).toHaveLength(2)
    }))
})
