import { addDays, lagosTodayIso, projectPercent } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, milestoneEvidence, projects } from '@/db/schema'
import { keptKey } from '@/storage'
import { withRollback } from '@/test/db'
import { createMember, createMilestone, createProject } from '@/test/factories'
import { nextPhaseState, undoProgress } from './progress.service'
import { projectsWorld } from './projects.test-world'

const today = lagosTodayIso()
const blank = { percentComplete: 0, actualStartOn: null, actualEndOn: null }

describe('phase actual dates follow %', () => {
  it('starts on the first move, ends at 100, clears the end below it and keeps the start at 0', () => {
    const started = nextPhaseState(blank, { percent: 5 }, today)
    expect(started).toEqual({ percentComplete: 5, actualStartOn: today, actualEndOn: null })
    const done = nextPhaseState(started, { percent: 100 }, today)
    expect(done.actualEndOn).toBe(today)
    expect(nextPhaseState(done, { percent: 95 }, today).actualEndOn).toBeNull()
    expect(nextPhaseState(started, { percent: 0 }, today).actualStartOn).toBe(today)
  })

  it('refuses a step that isn’t 5, a future date and dates out of order', () => {
    expect(() => nextPhaseState(blank, { percent: 62 }, today)).toThrow('Use steps of 5%.')
    expect(() =>
      nextPhaseState(blank, { percent: 10, actualStartOn: addDays(today, 1) }, today),
    ).toThrow('Enter a date on or before today.')
    expect(() =>
      nextPhaseState(
        blank,
        { percent: 100, actualStartOn: today, actualEndOn: addDays(today, -1) },
        today,
      ),
    ).toThrow('Enter an end date on or after the start.')
  })
})

async function world(tx: Parameters<typeof projectsWorld>[0]) {
  const w = await projectsWorld(tx)
  const p = await createProject(tx, w.org, {
    entityId: w.victoria.id,
    status: 'in_construction',
    phases: [
      {
        phase: 'site_prep',
        percentComplete: 100,
        actualStartOn: '2026-01-02',
        actualEndOn: '2026-02-01',
      },
      {
        phase: 'substructure',
        percentComplete: 100,
        actualStartOn: '2026-02-02',
        actualEndOn: '2026-05-01',
      },
      { phase: 'superstructure', percentComplete: 70, actualStartOn: '2026-05-02' },
      'roofing',
      'mep',
      'finishing',
      'external_works',
      'handover',
    ],
  })
  const slab = await createMilestone(tx, w.org, p, { plannedOn: addDays(today, -12) })
  return { ...w, p, slab }
}

describe('update progress', () => {
  it('saves phases and milestones together, one event each under one saveId, % stored as shared', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const saved = await w.client.projects.progress.update({
        projectId: w.p.id,
        expectedPlanVersion: 1,
        phases: [
          { phaseId: w.p.phaseOf('superstructure').id, percent: 75 },
          { phaseId: w.p.phaseOf('roofing').id, percent: 20 },
          { phaseId: w.p.phaseOf('site_prep').id, percent: 100 },
        ],
        milestones: [{ id: w.slab.id, doneOn: today, evidenceFileIds: [await w.evidence()] }],
      })
      const phases = saved.project.phases
      expect(saved.project.progressPercent).toBe(
        projectPercent(phases.map((ph) => ({ ...ph, budget: ph.budget ?? '0.00' }))),
      )
      expect(saved.project.progressPercent).toBe('44.50')
      expect(phases.find((ph) => ph.phase === 'roofing')?.actualStartOn).toBe(today)
      const events = await tx
        .select()
        .from(auditEvents)
        .where(and(eq(auditEvents.targetId, w.p.id), eq(auditEvents.actorUserId, w.kunle.user.id)))
      expect(events.map((e) => e.action).sort()).toEqual([
        'projects.milestone.done',
        'projects.progress.updated',
        'projects.progress.updated',
      ])
      const saveIds = new Set(events.map((e) => (e.metadata as { saveId: string }).saveId))
      expect([...saveIds]).toEqual([saved.undo?.saveId])
      expect(
        await tx
          .select()
          .from(milestoneEvidence)
          .where(eq(milestoneEvidence.milestoneId, w.slab.id)),
      ).toHaveLength(1)
    }))

  it('refuses a stale plan version, naming who saved, and changes nothing', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const phaseId = w.p.phaseOf('superstructure').id
      await w.client.projects.progress.update({
        projectId: w.p.id,
        expectedPlanVersion: 1,
        phases: [{ phaseId, percent: 75 }],
      })
      const [before] = await tx.select().from(projects).where(eq(projects.id, w.p.id))
      await expect(
        w.as(w.org.owner).projects.progress.update({
          projectId: w.p.id,
          expectedPlanVersion: 1,
          phases: [{ phaseId, percent: 80 }],
        }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'stale', changedByName: 'Kunle Ojo' },
        message: 'Kunle Ojo updated progress a moment ago. Check the latest, then save again.',
      })
      const [after] = await tx.select().from(projects).where(eq(projects.id, w.p.id))
      expect(after).toEqual(before)
    }))
})

describe('update progress out of scope', () => {
  it('answers NOT_FOUND before copying any evidence file', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const fileId = await w.evidence(w.funmi.user)
      await expect(
        w.as(w.funmi.user).projects.progress.update({
          projectId: w.p.id,
          expectedPlanVersion: 1,
          phases: [],
          milestones: [{ id: w.slab.id, doneOn: today, evidenceFileIds: [fileId] }],
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect(w.storage.hasObject(keptKey(w.org.id, fileId))).toBe(false)
    }))
})

describe('undo progress', () => {
  it('restores every phase and milestone of the save for its author within 2 minutes', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const saved = await w.client.projects.progress.update({
        projectId: w.p.id,
        expectedPlanVersion: 1,
        phases: [{ phaseId: w.p.phaseOf('roofing').id, percent: 20 }],
        milestones: [{ id: w.slab.id, doneOn: today, evidenceFileIds: [] }],
      })
      const undone = await w.client.projects.progress.undo({
        projectId: w.p.id,
        saveId: saved.undo?.saveId ?? '',
      })
      expect(undone.phases.find((ph) => ph.phase === 'roofing')).toMatchObject({
        percentComplete: 0,
        actualStartOn: null,
      })
      expect(undone.milestones[0]).toMatchObject({ doneOn: null, status: 'late' })
      expect(undone.progressPercent).toBe('41.00')
      await expect(
        w.client.projects.progress.undo({ projectId: w.p.id, saveId: saved.undo?.saveId ?? '' }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'undo_expired' } })
    }))

  it('audits the done date it clears', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const saved = await w.client.projects.progress.update({
        projectId: w.p.id,
        expectedPlanVersion: 1,
        phases: [],
        milestones: [{ id: w.slab.id, doneOn: today, evidenceFileIds: [] }],
      })
      await w.client.projects.progress.undo({ projectId: w.p.id, saveId: saved.undo?.saveId ?? '' })
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.targetId, w.p.id),
            eq(auditEvents.action, 'projects.milestone.undone'),
          ),
        )
      expect(event?.before).toEqual({ doneOn: today })
      expect(event?.after).toEqual({ doneOn: null })
    }))

  it('is refused for someone else, after 121 seconds, or after another save', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const save = async (percent: number, version: number) =>
        w.client.projects.progress.update({
          projectId: w.p.id,
          expectedPlanVersion: version,
          phases: [{ phaseId: w.p.phaseOf('roofing').id, percent }],
        })
      const first = await save(10, 1)
      const saveId = first.undo?.saveId ?? ''
      const admin = await createMember(tx, w.org, { role: 'admin' })
      const expired = { code: 'CONFLICT', data: { reason: 'undo_expired' } }
      await expect(
        w.as(admin.user).projects.progress.undo({ projectId: w.p.id, saveId }),
      ).rejects.toMatchObject(expired)
      const ctx = await w.ctxOf(w.kunle.user)
      const later = new Date(Date.now() + 121_000)
      await expect(undoProgress(ctx, { projectId: w.p.id, saveId }, later)).rejects.toMatchObject(
        expired,
      )
      await save(15, 2)
      await expect(
        w.client.projects.progress.undo({ projectId: w.p.id, saveId }),
      ).rejects.toMatchObject(expired)
    }))
})
