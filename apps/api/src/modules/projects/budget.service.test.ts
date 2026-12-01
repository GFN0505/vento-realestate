import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, boqItems, projectPhases, projects } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createBoqItem, createMember, createProject } from '@/test/factories'
import { costsWorld } from './costs.test-world'

const originals = async (tx: Parameters<Parameters<typeof withRollback>[0]>[0], id: string) =>
  Object.fromEntries(
    (
      await tx
        .select({ phase: projectPhases.phase, original: projectPhases.originalBudget })
        .from(projectPhases)
        .where(eq(projectPhases.projectId, id))
    ).map((r) => [r.phase, r.original]),
  )

describe('budget vs actual', () => {
  it('reads budget per phase with costs at ₦0 through the seam, totals equal to the phases', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      await createBoqItem(tx, w.org, w.vg, { quantity: '100', rate: '8600' })
      await createBoqItem(tx, w.org, w.vg, { phase: 'roofing', quantity: '10', rate: '50000' })
      const view = await w.client.projects.budget.get({ projectId: w.vg.id })
      const superstructure = view.phases.find((p) => p.phase === 'superstructure')
      expect(superstructure).toMatchObject({
        budget: '860000.00',
        originalBudget: null,
        committed: '0.00',
        actual: '0.00',
        spent: '0.00',
        remaining: '860000.00',
        usedPercent: '0.0',
        overBy: null,
      })
      expect(view.phases.find((p) => p.phase === 'handover')?.usedPercent).toBeNull()
      expect(view.totals).toMatchObject({ budget: '1360000.00', remaining: '1360000.00' })
      // Keep as original budget is an Owner or Admin act (decision 0035).
      expect(view).toMatchObject({ costsFrom: 'none', baselinedAt: null, canBaseline: false })
      const owner = await w.as(w.org.owner).projects.budget.get({ projectId: w.vg.id })
      expect(owner.canBaseline).toBe(true)
    }))
})

describe('original budget', () => {
  it('is kept at Start construction with a BoQ, in the same transaction, and audited', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const p = await createProject(tx, w.org, { entityId: w.victoria.id, name: 'Abuja Heights' })
      await createBoqItem(tx, w.org, p, { quantity: '100', rate: '8600' })
      const moved = await w.client.projects.setStatus({
        id: p.id,
        expectedVersion: 1,
        status: 'in_construction',
      })
      expect(moved.costs).toMatchObject({ budget: '860000.00', originalTotal: '860000.00' })
      expect(await originals(tx, p.id)).toMatchObject({
        superstructure: '860000.00',
        handover: '0.00',
      })
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(eq(auditEvents.targetId, p.id), eq(auditEvents.action, 'projects.budget.baselined')),
        )
      expect(event?.metadata).toMatchObject({
        trigger: 'construction_started',
        originalTotal: '860000.00',
      })
    }))

  it('keeps nothing when construction starts with an empty BoQ', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const p = await createProject(tx, w.org, { entityId: w.victoria.id, name: 'Abuja Heights' })
      const moved = await w.client.projects.setStatus({
        id: p.id,
        expectedVersion: 1,
        status: 'in_construction',
      })
      expect(moved.costs).toMatchObject({ budget: '0.00', originalTotal: null, baselinedAt: null })
    }))

  it('keeps the first original when the status moves back and forward again', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const p = await createProject(tx, w.org, { entityId: w.victoria.id, name: 'Abuja Heights' })
      await createBoqItem(tx, w.org, p, { quantity: '100', rate: '8600' })
      let d = await w.client.projects.setStatus({
        id: p.id,
        expectedVersion: 1,
        status: 'in_construction',
      })
      await w.client.projects.boq.addItem({
        projectId: p.id,
        phaseId: p.phaseOf('roofing').id,
        description: 'Roofing sheet 0.55 mm',
        unit: 'm²',
        quantity: '10',
        rate: '1000',
      })
      d = await w.client.projects.setStatus({
        id: p.id,
        expectedVersion: d.version,
        status: 'approved',
      })
      d = await w.client.projects.setStatus({
        id: p.id,
        expectedVersion: d.version,
        status: 'in_construction',
      })
      expect(d.costs).toMatchObject({ budget: '870000.00', originalTotal: '860000.00' })
    }))

  it('lets a person keep it once, in construction or later, at the total the page showed', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const keep = (expectedTotal: string) =>
        w.as(w.org.owner).projects.budget.baseline({ projectId: w.vg.id, expectedTotal })
      await expect(keep('0.00')).rejects.toMatchObject({ data: { reason: 'empty_boq' } })
      await createBoqItem(tx, w.org, w.vg, { quantity: '100', rate: '8600' })
      await w.as(w.org.owner).projects.boq.addItem({
        projectId: w.vg.id,
        phaseId: w.vg.phaseOf('roofing').id,
        description: 'Roofing sheet',
        unit: 'm²',
        quantity: '1',
        rate: '1000',
      })
      await expect(keep('860000.00')).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'stale', changedByName: 'Olumide Bankole' },
      })
      const kept = await keep('861000.00')
      expect(kept).toMatchObject({
        baselinedBy: { name: 'Olumide Bankole' },
        canBaseline: false,
        totals: { budget: '861000.00', originalBudget: '861000.00' },
      })
      await expect(keep('861000.00')).rejects.toMatchObject({
        data: { reason: 'already_baselined' },
      })
    }))

  it('lets only an owner or admin keep it: a project manager is refused (decision 0035)', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      await createBoqItem(tx, w.org, w.vg, { quantity: '1', rate: '100' })
      await expect(
        w.client.projects.budget.baseline({ projectId: w.vg.id, expectedTotal: '100.00' }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', data: { reason: 'permission' } })
      const admin = await createMember(tx, w.org, { role: 'admin', name: 'Aisha Bello' })
      const kept = await w.as(admin.user).projects.budget.baseline({
        projectId: w.vg.id,
        expectedTotal: '100.00',
      })
      expect(kept.baselinedBy).toEqual({ name: 'Aisha Bello' })
    }))

  it('keeps nothing when a completed project goes back to construction', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const p = await createProject(tx, w.org, {
        entityId: w.victoria.id,
        name: 'Victoria Gardens Phase 1',
        status: 'completed',
      })
      await createBoqItem(tx, w.org, p, { quantity: '1', rate: '100' })
      const back = await w.client.projects.setStatus({
        id: p.id,
        expectedVersion: 1,
        status: 'in_construction',
      })
      expect(back.costs).toMatchObject({ budget: '100.00', originalTotal: null, baselinedAt: null })
    }))

  it('refuses to keep it before construction starts', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const p = await createProject(tx, w.org, { entityId: w.victoria.id, name: 'Abuja Heights' })
      await createBoqItem(tx, w.org, p, { quantity: '1', rate: '100' })
      await expect(
        w.as(w.org.owner).projects.budget.baseline({ projectId: p.id, expectedTotal: '100.00' }),
      ).rejects.toMatchObject({
        data: { reason: 'not_started' },
        message: 'Start construction first: the original budget is the one you build to.',
      })
      expect((await w.client.projects.budget.get({ projectId: p.id })).canBaseline).toBe(false)
    }))

  it('gives a phase added after the baseline an original of ₦0, and keeps one with an original', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const p = await createProject(tx, w.org, {
        entityId: w.victoria.id,
        name: 'Abuja Heights',
        status: 'in_construction',
        phases: ['site_prep', 'superstructure', 'roofing'],
      })
      await createBoqItem(tx, w.org, p, { quantity: '100', rate: '8600' })
      await createBoqItem(tx, w.org, p, { phase: 'roofing', quantity: '1', rate: '5' })
      await w
        .as(w.org.owner)
        .projects.budget.baseline({ projectId: p.id, expectedTotal: '860005.00' })
      const [row] = await tx.select().from(projects).where(eq(projects.id, p.id))
      const phases = (await w.client.projects.get({ id: p.id })).phases.map((ph) => ({
        phase: ph.phase,
        plannedStartOn: ph.plannedStartOn,
        plannedEndOn: ph.plannedEndOn,
      }))
      const added = await w.client.projects.phases.set({
        projectId: p.id,
        expectedPlanVersion: row?.planVersion ?? 1,
        phases: [...phases, { phase: 'handover' }],
      })
      expect((await originals(tx, p.id)).handover).toBe('0.00')
      // Roofing's items go; its original budget keeps it.
      await tx.delete(boqItems).where(eq(boqItems.phaseId, p.phaseOf('roofing').id))
      await expect(
        w.client.projects.phases.set({
          projectId: p.id,
          expectedPlanVersion: added.planVersion,
          phases: phases.filter((ph) => ph.phase !== 'roofing'),
        }),
      ).rejects.toMatchObject({
        data: { reason: 'phase_in_use' },
        message: 'Roofing has an original budget, so it stays.',
      })
    }))
})
