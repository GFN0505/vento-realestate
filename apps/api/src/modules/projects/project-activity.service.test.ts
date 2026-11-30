import { lagosTodayIso } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createMilestone, createParcel, createProject } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { addProject, projectsWorld } from './projects.test-world'

describe('project activity', () => {
  it('reads every change in plain words, newest first, naming a hidden parcel as hidden', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const plot = await createParcel(tx, w.org, {
        entityId: w.parkview.id,
        name: 'Parkview Block B',
      })
      const idu = await createParcel(tx, w.org, {
        entityId: w.victoria.id,
        name: 'Idu family land',
      })
      const p = await w.client.projects.create(
        addProject(w.parkview.id, { parcelIds: [plot.id, idu.id] }),
      )
      await w.client.projects.setStatus({ id: p.id, expectedVersion: 1, status: 'in_construction' })
      await w.client.projects.progress.update({
        projectId: p.id,
        expectedPlanVersion: 1,
        phases: [{ phaseId: p.phases[0]?.id ?? '', percent: 25 }],
      })
      const mine = await w.client.projects.activity({ id: p.id })
      expect(mine.items.map((e) => e.what)).toEqual([
        'Site preparation 0% → 25%',
        'Started construction',
        expect.stringMatching(/^Linked parcel (Parkview Block B|Idu family land)$/),
        expect.stringMatching(/^Linked parcel (Parkview Block B|Idu family land)$/),
        'Created the project',
      ])
      // The first move starts the phase today: the sentence says the %, the row the start.
      expect(mine.items[0]?.changes.map((c) => c.label)).toEqual(['Actual start'])
      const funmis = await w.as(w.funmi.user).projects.activity({ id: p.id })
      const links = funmis.items.filter((e) => e.action === 'projects.project.parcel_linked')
      expect(links.map((e) => e.what).sort()).toEqual([
        "Linked a parcel in a company you can't see",
        'Linked parcel Parkview Block B',
      ])
      expect(JSON.stringify(funmis)).not.toContain('Idu family land')
    }))
})

describe('evidence links', () => {
  it('signs a 5-minute link for a milestone’s file, audited and kept out of Activity', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const p = await createProject(tx, w.org, {
        entityId: w.victoria.id,
        status: 'in_construction',
      })
      const m = await createMilestone(tx, w.org, p)
      const fileId = await w.evidence()
      await w.client.projects.milestones.markDone({
        id: m.id,
        expectedPlanVersion: 1,
        doneOn: lagosTodayIso(),
        evidenceFileIds: [fileId],
      })
      const link = await w.client.projects.evidence.link({
        milestoneId: m.id,
        fileId,
        disposition: 'inline',
      })
      expect(Date.parse(link.expiresAt) - Date.now()).toBeLessThanOrEqual(300_000)
      const issued = await tx
        .select()
        .from(auditEvents)
        .where(
          and(eq(auditEvents.targetId, p.id), eq(auditEvents.action, 'projects.file.link_issued')),
        )
      expect(issued).toHaveLength(1)
      const activity = await w.client.projects.activity({ id: p.id })
      expect(activity.items.map((e) => e.action)).not.toContain('projects.file.link_issued')
    }))

  it('answers NOT_FOUND outside scope or for a file that isn’t the milestone’s evidence', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const p = await createProject(tx, w.org, {
        entityId: w.victoria.id,
        status: 'in_construction',
      })
      const m = await createMilestone(tx, w.org, p)
      const fileId = await w.evidence()
      await w.client.projects.milestones.markDone({
        id: m.id,
        expectedPlanVersion: 1,
        doneOn: lagosTodayIso(),
        evidenceFileIds: [fileId],
      })
      const other = await w.evidence()
      await expect(
        w.client.projects.evidence.link({
          milestoneId: m.id,
          fileId: other,
          disposition: 'inline',
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(
        w
          .as(w.funmi.user)
          .projects.evidence.link({ milestoneId: m.id, fileId, disposition: 'inline' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('is rate-limited with Land’s link limiter', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const p = await createProject(tx, w.org, {
        entityId: w.victoria.id,
        status: 'in_construction',
      })
      const m = await createMilestone(tx, w.org, p)
      const fileId = await w.evidence()
      await w.client.projects.milestones.markDone({
        id: m.id,
        expectedPlanVersion: 1,
        doneOn: lagosTodayIso(),
        evidenceFileIds: [fileId],
      })
      const { client } = clientAs(tx, w.kunle.user, { storage: w.storage, rateLimit: true })
      const open = () =>
        client.projects.evidence.link({ milestoneId: m.id, fileId, disposition: 'inline' })
      for (let i = 0; i < 60; i++) await open()
      await expect(open()).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS' })
    }))
})
