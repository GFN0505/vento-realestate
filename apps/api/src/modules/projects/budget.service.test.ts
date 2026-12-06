import { supersedeBudgetInput } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, boqItems, projectPhases, projects } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createBoqItem, createMember, createProject, phaseSplitOf } from '@/test/factories'
import { supersedeOriginalBudget } from './budget.service'
import { refreshBudgets } from './budget-writes'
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
      // Purchasing is available here (internal), with no POs: ₦0 from the purchasing seam.
      expect(view).toMatchObject({
        costsFrom: 'purchasing',
        baselinedAt: null,
        canBaseline: false,
      })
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

describe('superseding the original budget (decision 0038)', () => {
  const REASON = 'The bank signed the revised BoQ on 1 Dec'
  type Tx = Parameters<Parameters<typeof withRollback>[0]>[0]

  async function revised(tx: Tx) {
    const w = await costsWorld(tx)
    await createBoqItem(tx, w.org, w.vg, { quantity: '100', rate: '8600' })
    await w
      .as(w.org.owner)
      .projects.budget.baseline({ projectId: w.vg.id, expectedTotal: '860000' })
    // A revision after the baseline: the budget is now ₦1,360,000, the original ₦860,000.
    await createBoqItem(tx, w.org, w.vg, { phase: 'roofing', quantity: '10', rate: '50000' })
    const asked = async (overrides: { expectedTotal?: string; reason?: string } = {}) => ({
      projectId: w.vg.id,
      expectedTotal: '1360000',
      expectedPhases: await phaseSplitOf(tx, w.vg),
      reason: REASON,
      ...overrides,
    })
    return { ...w, owner: w.as(w.org.owner), asked }
  }

  it('keeps the BoQ as it is now as version 2, rewrites the originals and keeps version 1', () =>
    withRollback(async (tx) => {
      const w = await revised(tx)
      const view = await w.owner.projects.budget.supersede(await w.asked())
      expect(view.totals).toMatchObject({ budget: '1360000.00', originalBudget: '1360000.00' })
      expect(await originals(tx, w.vg.id)).toMatchObject({
        superstructure: '860000.00',
        roofing: '500000.00',
      })
      expect(view.baselines).toMatchObject([
        { version: 2, trigger: 'superseded', total: '1360000.00', reason: REASON },
        { version: 1, trigger: 'kept_by_person', total: '860000.00', reason: null },
      ])
      expect(view.baselinedBy).toEqual({ name: 'Olumide Bankole' })
      // Every phase now equals its original: nothing more to supersede until the BoQ moves.
      expect(view.canSupersede).toBe(false)
      const [project] = await tx.select().from(projects).where(eq(projects.id, w.vg.id))
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.targetId, w.vg.id),
            eq(auditEvents.action, 'projects.budget.superseded'),
          ),
        )
      expect(event).toMatchObject({
        before: { originalTotal: '860000.00' },
        after: { originalTotal: '1360000.00' },
        metadata: { version: 2, fromTotal: '860000.00', toTotal: '1360000.00', reason: REASON },
      })
      expect(project?.budgetBaselineId).not.toBeNull()
    }))

  it('emails every other active owner, and the audit says how many were told', () =>
    withRollback(async (tx) => {
      const w = await revised(tx)
      const other = await createMember(tx, w.org, { role: 'owner', name: 'Ngozi Eze' })
      const { emails } = await supersedeOriginalBudget(
        await w.ctxOf(w.org.owner),
        supersedeBudgetInput.parse(await w.asked()),
      )
      expect(emails.map((e) => e.to)).toEqual([other.user.email])
      expect(emails[0]).toMatchObject({
        tag: 'projects_alert',
        subject:
          'Vento Real Estate: Olumide Bankole superseded the original budget of Victoria Gardens Phase 2',
      })
      expect(emails[0]?.text).toContain('₦860,000 → ₦1,360,000 (version 2)')
      expect(emails[0]?.text).toContain(REASON)
      const [event] = await tx
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.targetId, w.vg.id),
            eq(auditEvents.action, 'projects.budget.superseded'),
          ),
        )
      expect(event?.metadata).toMatchObject({ ownersAlerted: 1 })
    }))

  it('is the owners’ alone: an admin or project manager is refused, and only owners are offered it', () =>
    withRollback(async (tx) => {
      const w = await revised(tx)
      const admin = await createMember(tx, w.org, { role: 'admin', name: 'Ope Martins' })
      const input = await w.asked()
      for (const user of [admin.user, w.kunle.user]) {
        await expect(w.as(user).projects.budget.supersede(input)).rejects.toMatchObject({
          code: 'FORBIDDEN',
          data: { reason: 'owner_only' },
          message: 'Only owners can supersede the original budget.',
        })
        expect((await w.as(user).projects.budget.get({ projectId: w.vg.id })).canSupersede).toBe(
          false,
        )
      }
      expect((await w.owner.projects.budget.get({ projectId: w.vg.id })).canSupersede).toBe(true)
    }))

  it('refuses a stale total, a project with no original budget, and a reason under 10 characters', () =>
    withRollback(async (tx) => {
      const w = await revised(tx)
      await expect(
        w.owner.projects.budget.supersede(await w.asked({ expectedTotal: '860000' })),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'stale' } })
      await createBoqItem(tx, w.org, w.pv, { quantity: '1', rate: '100' })
      await expect(
        w.owner.projects.budget.supersede({
          projectId: w.pv.id,
          expectedTotal: '100',
          expectedPhases: await phaseSplitOf(tx, w.pv),
          reason: REASON,
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'not_baselined' } })
      await expect(
        w.owner.projects.budget.supersede(await w.asked({ reason: 'Bank' })),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    }))

  it('refuses money moved between phases at the same total as stale', () =>
    withRollback(async (tx) => {
      const w = await revised(tx)
      const shown = await w.asked()
      // ₦100,000 moves from Roofing to Superstructure while the dialog is open.
      const [roofing] = await tx
        .select()
        .from(boqItems)
        .where(eq(boqItems.phaseId, w.vg.phaseOf('roofing').id))
      await tx
        .update(boqItems)
        .set({ quantity: '8.000', amount: '400000.00' })
        .where(eq(boqItems.id, roofing?.id ?? ''))
      await createBoqItem(tx, w.org, w.vg, { quantity: '1', rate: '100000', sortOrder: 2 })
      await refreshBudgets(tx, { organizationId: w.org.id }, w.vg.id, [w.vg.phaseOf('roofing').id])
      expect((await w.owner.projects.budget.get({ projectId: w.vg.id })).totals.budget).toBe(
        '1360000.00',
      )
      await expect(w.owner.projects.budget.supersede(shown)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'stale' },
      })
    }))

  it('refuses to supersede when every phase already equals its original', () =>
    withRollback(async (tx) => {
      const w = await revised(tx)
      await w.owner.projects.budget.supersede(await w.asked())
      await expect(
        w.owner.projects.budget.supersede(await w.asked({ reason: `${REASON}, again` })),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'nothing_to_supersede' } })
    }))
})
