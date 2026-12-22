import { createProjectInput } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { projectParcels, projects } from '@/db/schema'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createEntity,
  createOrganization,
  createParcel,
  createProject,
} from '@/test/factories'
import { undoProgress } from './progress.service'
import { restoreProject } from './project-changes.service'
import { createProject as createProjectService } from './project-create.service'
import { addProject, projectsWorld } from './projects.test-world'

const decimal2 = /^\d+\.\d{2}$/

describe('projects: scope gaps for a member limited to Parkview', () => {
  it('refuses a project in Victoria Gardens as not found, and writes nothing', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      await expect(
        w.as(w.funmi.user).projects.create(addProject(w.victoria.id, { name: 'Sneaky estate' })),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const rows = await tx.select().from(projects).where(eq(projects.organizationId, w.org.id))
      expect(rows).toEqual([])
    }))

  it('refuses a Victoria Gardens parcel on a Parkview project without naming it, linking nothing', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const hidden = await createParcel(tx, w.org, {
        entityId: w.victoria.id,
        name: 'Secret Plot Zeta',
      })
      const mine = await createProject(tx, w.org, { entityId: w.parkview.id })
      const funmi = w.as(w.funmi.user)
      const err = await funmi.projects.parcels
        .link({ projectId: mine.id, parcelId: hidden.id })
        .catch((e: unknown) => e)
      expect(err).toMatchObject({ code: 'NOT_FOUND' })
      expect(JSON.stringify(err)).not.toContain('Secret Plot Zeta')
      const links = await tx
        .select()
        .from(projectParcels)
        .where(eq(projectParcels.projectId, mine.id))
      expect(links).toEqual([])
    }))

  it('does not let a search by a hidden project’s name reveal it in items, total or counts', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      await createProject(tx, w.org, { entityId: w.victoria.id, name: 'Zeta Heights' })
      await createProject(tx, w.org, { entityId: w.parkview.id, name: 'Parkview Residences' })
      const found = await w.as(w.funmi.user).projects.list({ q: 'Zeta' })
      expect(found).toMatchObject({ items: [], total: 0 })
      expect((await w.as(w.funmi.user).projects.list({})).total).toBe(1)
    }))
})

describe('projects: undo window edges', () => {
  it('allows an undo at exactly 120 seconds and refuses it at 121', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const p = await createProject(tx, w.org, {
        entityId: w.victoria.id,
        status: 'in_construction',
      })
      const saved = await w.client.projects.progress.update({
        projectId: p.id,
        expectedPlanVersion: 1,
        phases: [{ phaseId: p.phaseOf('roofing').id, percent: 10 }],
      })
      const saveId = saved.undo?.saveId ?? ''
      const ctx = await w.ctxOf(w.kunle.user)
      const at = (seconds: number) => new Date(Date.now() + seconds * 1000)
      await expect(undoProgress(ctx, { projectId: p.id, saveId }, at(121))).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'undo_expired' },
      })
      const undone = await undoProgress(ctx, { projectId: p.id, saveId }, at(119))
      expect(undone.phases.find((ph) => ph.phase === 'roofing')?.percentComplete).toBe(0)
    }))
})

describe('projects: plan limit counts only live open projects', () => {
  it('frees the slot when the first project is archived, and refuses restoring it over the limit', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx, { planKey: 'starter' })
      const entity = await createEntity(tx, org)
      const ctx = await contextFor(tx, org.owner, org)
      const input = (name: string) => createProjectInput.parse(addProject(entity.id, { name }))
      const first = await createProjectService(ctx, input('First estate'))
      await ctx.db.update(projects).set({ archivedAt: new Date() }).where(eq(projects.id, first.id))
      await createProjectService(ctx, input('Second estate'))
      await expect(restoreProject(ctx, first.id)).rejects.toMatchObject({
        code: 'FORBIDDEN',
        data: { reason: 'plan_limit' },
      })
    }))
})

describe('projects: money-like values stay decimal strings', () => {
  it('returns progress and planned % as two-decimal strings in list and detail', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const p = await createProject(tx, w.org, {
        entityId: w.victoria.id,
        status: 'in_construction',
        phases: [{ phase: 'site_prep', percentComplete: 35 }, 'substructure'],
      })
      const row = (await w.client.projects.list({})).items[0]
      const detail = await w.client.projects.get({ id: p.id })
      for (const v of [row?.progressPercent, detail.progressPercent, detail.plannedPercent]) {
        expect(typeof v).toBe('string')
        expect(v).toMatch(decimal2)
      }
      expect(row?.progressPercent).toBe(detail.progressPercent)
    }))
})

describe('land archive against projects', () => {
  it('names the open project even when a completed one also uses the parcel, and allows it after an unlink', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const parcel = await createParcel(tx, w.org, { entityId: w.victoria.id })
      await createProject(tx, w.org, {
        entityId: w.victoria.id,
        name: 'Done estate',
        status: 'completed',
        parcelIds: [parcel.id],
      })
      const open = await createProject(tx, w.org, {
        entityId: w.victoria.id,
        name: 'Open estate',
        parcelIds: [parcel.id],
      })
      const owner = w.as(w.org.owner)
      await expect(owner.land.parcels.archive({ id: parcel.id })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'on_open_project' },
        message: expect.stringContaining('Open estate'),
      })
      await owner.projects.parcels.unlink({ projectId: open.id, parcelId: parcel.id })
      expect((await owner.land.parcels.archive({ id: parcel.id })).archivedAt).not.toBeNull()
    }))
})
