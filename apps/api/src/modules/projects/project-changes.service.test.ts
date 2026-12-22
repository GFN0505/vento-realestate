import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, parcels, projectAreas } from '@/db/schema'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createEntity,
  createMember,
  createOrganization,
  createParcel,
  createProject,
} from '@/test/factories'
import { archiveProject, restoreProject, setProjectStatus } from './project-changes.service'
import { addProject, projectsWorld } from './projects.test-world'

describe('edit project', () => {
  it('refuses a stale version, naming who saved', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const p = await w.client.projects.create(addProject(w.victoria.id))
      await w.as(w.org.owner).projects.update({ id: p.id, expectedVersion: 1, name: 'VG Phase 2' })
      await expect(
        w.client.projects.update({ id: p.id, expectedVersion: 1, plannedUnits: 60 }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'stale', changedByName: 'Olumide Bankole' },
        message:
          'Olumide Bankole changed this project a moment ago. Check the latest, then save again.',
      })
    }))

  it('moves a project to another company only when both are in scope', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const p = await createProject(tx, w.org, { entityId: w.parkview.id, managerMemberId: null })
      const funmi = w.as(w.funmi.user)
      await expect(
        funmi.projects.update({ id: p.id, expectedVersion: 1, entityId: w.victoria.id }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const moved = await w.client.projects.update({
        id: p.id,
        expectedVersion: 1,
        entityId: w.victoria.id,
      })
      expect(moved.entity.name).toBe('Victoria Gardens Dev. Ltd')
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(eq(auditEvents.targetId, p.id), eq(auditEvents.action, 'projects.project.updated')),
        )
      expect(event?.metadata).toMatchObject({
        entityId: w.victoria.id,
        fromEntityId: w.parkview.id,
      })
    }))

  it('refuses dates that would leave a phase outside, naming it', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const p = await w.client.projects.create(addProject(w.victoria.id))
      await expect(
        w.client.projects.update({
          id: p.id,
          expectedVersion: 1,
          plannedStartOn: '2026-03-01',
          plannedHandoverOn: '2027-12-31',
        }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'phases_outside_dates' },
        message:
          'Site preparation starts on 1 Jan 2026, before the new planned start. Move it first.',
      })
    }))

  it('archives areas left out and audits a rename', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const p = await w.client.projects.create(
        addProject(w.victoria.id, { areas: ['Block A', 'Block B'] }),
      )
      const [a] = p.areas
      const saved = await w.client.projects.update({
        id: p.id,
        expectedVersion: 1,
        areas: [{ id: a?.id, name: 'Block A1' }, { name: 'Block C' }],
      })
      expect(saved.areas.map((x) => x.name)).toEqual(['Block A1', 'Block C'])
      const rows = await tx.select().from(projectAreas).where(eq(projectAreas.projectId, p.id))
      expect(rows.find((r) => r.name === 'Block B')?.archivedAt).not.toBeNull()
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(eq(auditEvents.targetId, p.id), eq(auditEvents.action, 'projects.project.updated')),
        )
      expect(event?.before).toEqual({ areas: ['Block A', 'Block B'] })
      expect(event?.after).toEqual({ areas: ['Block A1', 'Block C'] })
    }))
})

describe('project status', () => {
  it('moves one step at a time, skips approved, and goes back', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const p = await w.client.projects.create(addProject(w.victoria.id))
      const built = await w.client.projects.setStatus({
        id: p.id,
        expectedVersion: 1,
        status: 'in_construction',
      })
      expect(built.nextStatuses.map((s) => s.label)).toEqual(['Mark completed', 'Back to approved'])
      await expect(
        w.client.projects.setStatus({ id: p.id, expectedVersion: 2, status: 'handed_over' }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'status_not_next' } })
      const back = await w.client.projects.setStatus({
        id: p.id,
        expectedVersion: 2,
        status: 'approved',
      })
      expect(back.status).toBe('approved')
    }))

  it('needs both dates to leave planning', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const p = await w.client.projects.create(
        addProject(w.victoria.id, { plannedStartOn: null, plannedHandoverOn: null }),
      )
      await expect(
        w.client.projects.setStatus({ id: p.id, expectedVersion: 1, status: 'approved' }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'status_needs_dates' } })
    }))

  it('counts handed over → completed against the plan again', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx, { planKey: 'starter' })
      const entity = await createEntity(tx, org)
      const done = await createProject(tx, org, { entityId: entity.id, status: 'handed_over' })
      await createProject(tx, org, { entityId: entity.id, name: 'Lekki Pearl' })
      const ctx = await contextFor(tx, org.owner, org)
      await expect(
        setProjectStatus(ctx, { id: done.id, expectedVersion: 1, status: 'completed' }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', data: { reason: 'plan_limit' } })
    }))

  it('refuses changes to an archived project', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const p = await createProject(tx, w.org, { entityId: w.victoria.id, archived: true })
      await expect(
        w.client.projects.setStatus({ id: p.id, expectedVersion: 1, status: 'approved' }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'project_archived' } })
    }))
})

describe('archive and restore', () => {
  it('is idempotent both ways (Undo double-clicks)', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const p = await createProject(tx, w.org, { entityId: w.victoria.id })
      expect((await w.client.projects.archive({ id: p.id })).archivedAt).not.toBeNull()
      expect((await w.client.projects.archive({ id: p.id })).archivedAt).not.toBeNull()
      expect((await w.client.projects.restore({ id: p.id })).archivedAt).toBeNull()
      expect((await w.client.projects.restore({ id: p.id })).archivedAt).toBeNull()
      const events = await tx.select().from(auditEvents).where(eq(auditEvents.targetId, p.id))
      expect(events.map((e) => e.action).sort()).toEqual([
        'projects.project.archived',
        'projects.project.restored',
      ])
    }))

  it('refuses a restore over the limit unless handed over, and one whose name is taken', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx, { planKey: 'starter' })
      const entity = await createEntity(tx, org)
      const ctx = await contextFor(tx, org.owner, org)
      const old = await createProject(tx, org, { entityId: entity.id, archived: true })
      const handed = await createProject(tx, org, {
        entityId: entity.id,
        name: 'Handed estate',
        status: 'handed_over',
        archived: true,
      })
      await createProject(tx, org, { entityId: entity.id, name: 'Lekki Pearl' })
      await expect(restoreProject(ctx, old.id)).rejects.toMatchObject({
        data: { reason: 'plan_limit' },
      })
      expect((await restoreProject(ctx, handed.id)).archivedAt).toBeNull()
      await archiveProject(ctx, handed.id)
      await createProject(tx, org, {
        entityId: entity.id,
        name: 'Handed estate',
        status: 'handed_over',
      })
      await expect(restoreProject(ctx, handed.id)).rejects.toMatchObject({
        data: { reason: 'name_taken' },
      })
    }))
})

describe('reopening a project on an archived parcel', () => {
  const archivedRefusal = {
    code: 'CONFLICT',
    data: { reason: 'parcel_archived' },
    message: 'Plot 22 has been archived. Restore it or unlink it first.',
  }

  async function onArchivedParcel(
    tx: Parameters<typeof projectsWorld>[0],
    options: Parameters<typeof createProject>[2],
    company: 'victoria' | 'parkview' = 'victoria',
  ) {
    const w = await projectsWorld(tx)
    const parcel = await createParcel(tx, w.org, { entityId: w.victoria.id, name: 'Plot 22' })
    const p = await createProject(tx, w.org, {
      entityId: w[company].id,
      parcelIds: [parcel.id],
      ...options,
    })
    // The project isn't open, so Land lets the parcel go.
    await tx.update(parcels).set({ archivedAt: new Date() }).where(eq(parcels.id, parcel.id))
    return { w, p }
  }

  it('refuses moving a completed project back into construction, naming the parcel', () =>
    withRollback(async (tx) => {
      const { w, p } = await onArchivedParcel(tx, { status: 'completed' })
      await expect(
        w.client.projects.setStatus({ id: p.id, expectedVersion: 1, status: 'in_construction' }),
      ).rejects.toMatchObject(archivedRefusal)
    }))

  it('refuses restoring an archived planning project, and lets a handed-over one back', () =>
    withRollback(async (tx) => {
      const { w, p } = await onArchivedParcel(tx, { archived: true })
      await expect(w.as(w.org.owner).projects.restore({ id: p.id })).rejects.toMatchObject(
        archivedRefusal,
      )
      const handed = await createProject(tx, w.org, {
        entityId: w.victoria.id,
        name: 'Handed estate',
        status: 'handed_over',
        archived: true,
      })
      expect((await w.as(w.org.owner).projects.restore({ id: handed.id })).archivedAt).toBeNull()
    }))

  it('does not name a parcel in a company the caller can’t see', () =>
    withRollback(async (tx) => {
      const { w, p } = await onArchivedParcel(tx, { status: 'completed' }, 'parkview')
      const builder = await createMember(tx, w.org, {
        role: 'project_manager',
        entityIds: [w.parkview.id],
      })
      await expect(
        w.as(builder.user).projects.setStatus({
          id: p.id,
          expectedVersion: 1,
          status: 'in_construction',
        }),
      ).rejects.toMatchObject({
        data: { reason: 'parcel_archived' },
        message:
          "A parcel in a company you can't see has been archived. Ask an owner to restore or unlink it.",
      })
    }))
})
