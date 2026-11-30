import { addDays, lagosTodayIso } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { milestoneEvidence } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createMilestone, createProject, createReadyFile } from '@/test/factories'
import { projectsWorld } from './projects.test-world'

const today = lagosTodayIso()

describe('milestones', () => {
  it('adds one inside the project’s dates and refuses a planned date outside them', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const p = await createProject(tx, w.org, { entityId: w.victoria.id })
      const added = await w.client.projects.milestones.create({
        projectId: p.id,
        expectedPlanVersion: 1,
        phaseId: p.phaseOf('roofing').id,
        name: 'Roof slab · Block C',
        plannedOn: '2027-03-01',
      })
      expect(added.milestones).toMatchObject([
        { name: 'Roof slab · Block C', plannedOn: '2027-03-01', forecastOn: '2027-03-01' },
      ])
      await expect(
        w.client.projects.milestones.create({
          projectId: p.id,
          expectedPlanVersion: 2,
          phaseId: p.phaseOf('roofing').id,
          name: 'Too late',
          plannedOn: '2028-03-01',
        }),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'date_outside_project' },
        message: 'Plan it between 1 Jan 2026 and 31 Dec 2027.',
      })
    }))

  it('locks the planned date outside planning, while the forecast moves past handover', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const p = await createProject(tx, w.org, {
        entityId: w.victoria.id,
        status: 'in_construction',
      })
      const m = await createMilestone(tx, w.org, p, { plannedOn: '2027-12-01' })
      await expect(
        w.client.projects.milestones.update({
          id: m.id,
          expectedPlanVersion: 1,
          plannedOn: '2027-12-10',
        }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'baseline_locked' },
        message: 'Move the forecast date instead.',
      })
      const moved = await w.client.projects.milestones.update({
        id: m.id,
        expectedPlanVersion: 1,
        forecastOn: '2028-01-15',
      })
      expect(moved.milestones[0]).toMatchObject({
        plannedOn: '2027-12-01',
        forecastOn: '2028-01-15',
        status: 'late',
        afterHandover: true,
      })
    }))

  it('removes one only in planning and not done', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const p = await createProject(tx, w.org, { entityId: w.victoria.id })
      const done = await createMilestone(tx, w.org, p, {
        name: 'Site cleared',
        doneOn: '2026-02-01',
      })
      const open = await createMilestone(tx, w.org, p)
      await expect(
        w.client.projects.milestones.remove({ id: done.id, expectedPlanVersion: 1 }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'milestone_done' } })
      const left = await w.client.projects.milestones.remove({
        id: open.id,
        expectedPlanVersion: 1,
      })
      expect(left.milestones.map((x) => x.name)).toEqual(['Site cleared'])
      const built = await createProject(tx, w.org, {
        entityId: w.victoria.id,
        name: 'Lekki Pearl',
        status: 'in_construction',
      })
      const later = await createMilestone(tx, w.org, built)
      await expect(
        w.client.projects.milestones.remove({ id: later.id, expectedPlanVersion: 1 }),
      ).rejects.toMatchObject({ data: { reason: 'baseline_locked' } })
    }))

  it('keeps a reopened milestone that has evidence, saying why', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const p = await createProject(tx, w.org, { entityId: w.victoria.id })
      const m = await createMilestone(tx, w.org, p)
      const file = await createReadyFile(tx, w.org, {
        uploadedBy: w.org.owner,
        purpose: 'milestone_evidence',
        attached: true,
      })
      await tx.insert(milestoneEvidence).values({
        organizationId: w.org.id,
        milestoneId: m.id,
        fileId: file.id,
        addedByUserId: w.org.owner.id,
      })
      await expect(
        w.client.projects.milestones.remove({ id: m.id, expectedPlanVersion: 1 }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'milestone_has_evidence' },
        message: "This milestone has evidence, so it stays in the plan's history.",
      })
    }))

  it('marks one done with evidence and reopens it with what happened', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const p = await createProject(tx, w.org, {
        entityId: w.victoria.id,
        status: 'in_construction',
      })
      const m = await createMilestone(tx, w.org, p, { plannedOn: addDays(today, 3) })
      const saved = await w.client.projects.milestones.markDone({
        id: m.id,
        expectedPlanVersion: 1,
        doneOn: today,
        evidenceFileIds: [await w.evidence()],
      })
      expect(saved.undo).not.toBeNull()
      expect(saved.project.milestones[0]).toMatchObject({
        status: 'done',
        doneBy: { name: 'Kunle Ojo' },
        evidence: [{ name: 'Slab certificate.pdf', kind: 'pdf' }],
      })
      await expect(
        w.client.projects.milestones.markDone({
          id: m.id,
          expectedPlanVersion: 2,
          doneOn: today,
          evidenceFileIds: [],
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'milestone_done' } })
      const reopened = await w.client.projects.milestones.reopen({
        id: m.id,
        expectedPlanVersion: 2,
        reason: 'Slab failed inspection',
      })
      expect(reopened.milestones[0]).toMatchObject({ status: 'due_soon', doneOn: null })
      expect(reopened.milestones[0]?.evidence).toHaveLength(1)
      await expect(
        w.client.projects.milestones.reopen({ id: m.id, expectedPlanVersion: 3, reason: 'Again' }),
      ).rejects.toMatchObject({ data: { reason: 'not_done' } })
    }))

  it('refuses evidence uploaded for another purpose', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const p = await createProject(tx, w.org, {
        entityId: w.victoria.id,
        status: 'in_construction',
      })
      const m = await createMilestone(tx, w.org, p)
      const { createReadyFile } = await import('@/test/factories')
      const titleDoc = await createReadyFile(tx, w.org, {
        uploadedBy: w.kunle.user,
        storage: w.storage,
      })
      await expect(
        w.client.projects.milestones.markDone({
          id: m.id,
          expectedPlanVersion: 1,
          doneOn: today,
          evidenceFileIds: [titleDoc.id],
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'file_unavailable' } })
    }))
})
