import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createMilestone, createProject } from '@/test/factories'
import { projectsWorld } from './projects.test-world'

const all = [
  'site_prep',
  'substructure',
  'superstructure',
  'roofing',
  'mep',
  'finishing',
  'handover',
] as const

describe('edit phases', () => {
  it('removes a phase at 0% with no milestones, renormalising the project %, and adds it back', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const p = await createProject(tx, w.org, {
        entityId: w.victoria.id,
        phases: [
          ...all.map((phase) => ({ phase, percentComplete: phase === 'site_prep' ? 100 : 0 })),
          'external_works',
        ],
      })
      const removed = await w.client.projects.phases.set({
        projectId: p.id,
        expectedPlanVersion: 1,
        phases: all.map((phase) => ({ phase })),
      })
      expect(removed.phases.map((ph) => ph.phase)).not.toContain('external_works')
      // 5 ÷ 93 rather than 5 ÷ 100.
      expect(removed.progressPercent).toBe('5.38')
      const back = await w.client.projects.phases.set({
        projectId: p.id,
        expectedPlanVersion: 2,
        phases: [...all, 'external_works' as const].map((phase) => ({ phase })),
      })
      expect(back.phases).toHaveLength(8)
      expect(back.progressPercent).toBe('5.00')
    }))

  it('refuses to remove a phase that has started or has milestones, saying why', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const p = await createProject(tx, w.org, {
        entityId: w.victoria.id,
        phases: ['site_prep', { phase: 'superstructure', percentComplete: 20 }, 'roofing'],
      })
      await createMilestone(tx, w.org, p, { phase: 'roofing' })
      await expect(
        w.client.projects.phases.set({
          projectId: p.id,
          expectedPlanVersion: 1,
          phases: [{ phase: 'site_prep' }, { phase: 'roofing' }],
        }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'phase_in_use' },
        message: 'Superstructure is 20% done. Set it back to 0% before removing it.',
      })
      await expect(
        w.client.projects.phases.set({
          projectId: p.id,
          expectedPlanVersion: 1,
          phases: [{ phase: 'site_prep' }, { phase: 'superstructure' }],
        }),
      ).rejects.toMatchObject({ message: 'Roofing has milestones. Move them first.' })
    }))

  it('locks planned dates outside planning and keeps them inside the project’s dates', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const p = await createProject(tx, w.org, {
        entityId: w.victoria.id,
        status: 'in_construction',
        phases: ['site_prep'],
      })
      await expect(
        w.client.projects.phases.set({
          projectId: p.id,
          expectedPlanVersion: 1,
          phases: [
            { phase: 'site_prep', plannedStartOn: '2026-01-01', plannedEndOn: '2026-02-01' },
          ],
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'baseline_locked' } })
      const planning = await createProject(tx, w.org, {
        entityId: w.victoria.id,
        name: 'Abuja Heights',
        phases: ['site_prep'],
      })
      await expect(
        w.client.projects.phases.set({
          projectId: planning.id,
          expectedPlanVersion: 1,
          phases: [
            { phase: 'site_prep', plannedStartOn: '2025-12-01', plannedEndOn: '2026-02-01' },
          ],
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'date_outside_project' } })
    }))

  it('audits the planned dates of each phase moved, before and after', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const p = await createProject(tx, w.org, {
        entityId: w.victoria.id,
        phases: [
          { phase: 'site_prep', plannedStartOn: '2026-01-01', plannedEndOn: '2026-02-01' },
          { phase: 'roofing', plannedStartOn: '2026-06-01', plannedEndOn: '2026-07-01' },
        ],
      })
      await w.client.projects.phases.set({
        projectId: p.id,
        expectedPlanVersion: 1,
        phases: [
          { phase: 'site_prep', plannedStartOn: '2026-01-01', plannedEndOn: '2026-02-01' },
          { phase: 'roofing', plannedStartOn: '2026-06-15', plannedEndOn: '2026-08-01' },
        ],
      })
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(eq(auditEvents.targetId, p.id), eq(auditEvents.action, 'projects.phases.changed')),
        )
      const dates = (side: unknown) => (side as { dates?: unknown } | null)?.dates
      // Only the moved phase: Site preparation kept its dates.
      expect(dates(event?.before)).toEqual({ Roofing: { start: '2026-06-01', end: '2026-07-01' } })
      expect(dates(event?.after)).toEqual({ Roofing: { start: '2026-06-15', end: '2026-08-01' } })
    }))
})
