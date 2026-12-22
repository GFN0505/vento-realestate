import { createProjectInput } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, projectAreas, projectParcels, projects } from '@/db/schema'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createCustomRole,
  createEntity,
  createMember,
  createOrganization,
  createParcel,
  createProject as createProjectRow,
} from '@/test/factories'
import { createProject } from './project-create.service'
import { addProject, projectsWorld } from './projects.test-world'

describe('create project', () => {
  it('creates a planning project with eight phases inside its dates, audited', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const p = await w.client.projects.create(addProject(w.victoria.id, { areas: ['Block A'] }))
      expect(p).toMatchObject({
        status: 'planning',
        progressPercent: '0.00',
        manager: { name: 'Kunle Ojo' },
        areas: [{ name: 'Block A' }],
        entity: { name: 'Victoria Gardens Dev. Ltd' },
      })
      expect(p.phases.map((ph) => ph.phase)).toEqual([
        'site_prep',
        'substructure',
        'superstructure',
        'roofing',
        'mep',
        'finishing',
        'external_works',
        'handover',
      ])
      expect(p.phases[0]?.plannedStartOn).toBe('2026-01-01')
      expect(p.phases.at(-1)?.plannedEndOn).toBe('2027-12-31')
      const events = await tx.select().from(auditEvents).where(eq(auditEvents.targetId, p.id))
      expect(events.map((e) => e.action)).toEqual(['projects.project.created'])
    }))

  it('takes a project with no dates while planning, with all eight phases undated', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const p = await w.client.projects.create(
        addProject(w.victoria.id, { plannedStartOn: null, plannedHandoverOn: null }),
      )
      expect(p.plannedStartOn).toBeNull()
      expect(p.phases.every((ph) => ph.plannedStartOn === null)).toBe(true)
    }))

  it('links parcels in the same transaction, and a bad one rolls everything back', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const plot = await createParcel(tx, w.org, { entityId: w.victoria.id })
      const archived = await createParcel(tx, w.org, { entityId: w.victoria.id, archived: true })
      await expect(
        w.client.projects.create(addProject(w.victoria.id, { parcelIds: [plot.id, archived.id] })),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect(await tx.select().from(projects).where(eq(projects.organizationId, w.org.id))).toEqual(
        [],
      )
      const p = await w.client.projects.create(addProject(w.victoria.id, { parcelIds: [plot.id] }))
      expect(p.parcels?.items.map((x) => x.name)).toEqual(['Plot 22, Folu Ayo'])
      const links = await tx.select().from(projectParcels).where(eq(projectParcels.projectId, p.id))
      expect(links).toHaveLength(1)
    }))

  it('refuses a name taken in scope by name, and outside scope without naming it', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      await createProjectRow(tx, w.org, { entityId: w.victoria.id, name: 'Lekki Pearl' })
      await expect(
        w.client.projects.create(addProject(w.victoria.id, { name: 'lekki pearl' })),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'name_taken' },
        message: "There's already a project called lekki pearl.",
      })
      await expect(
        w.as(w.funmi.user).projects.create(addProject(w.parkview.id, { name: 'Lekki Pearl' })),
      ).rejects.toMatchObject({
        data: { reason: 'name_taken' },
        message: "There's already a project with this name. Choose another name.",
      })
    }))

  it('refuses a project over the plan limit, and internal organizations skip it', () =>
    withRollback(async (tx) => {
      // Starter includes one project. Projects is still `internal`, so call the service itself.
      const org = await createOrganization(tx, { planKey: 'starter' })
      const entity = await createEntity(tx, org)
      const ctx = await contextFor(tx, org.owner, org)
      const input = (name: string) => createProjectInput.parse(addProject(entity.id, { name }))
      await createProject(ctx, input('First estate'))
      await expect(createProject(ctx, input('Second estate'))).rejects.toMatchObject({
        code: 'FORBIDDEN',
        data: { reason: 'plan_limit', limit: 'projects', included: 1 },
      })
      const w = await projectsWorld(tx)
      await w.client.projects.create(addProject(w.victoria.id, { name: 'First estate' }))
      await w.client.projects.create(addProject(w.victoria.id, { name: 'Second estate' }))
    }))

  it('makes the creator the manager, and refuses a chosen manager who can’t edit projects', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const grace = await createMember(tx, w.org, { role: 'sales', name: 'Grace Umeh' })
      await expect(
        w.client.projects.create(addProject(w.victoria.id, { managerMemberId: grace.member.id })),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'manager_unavailable' } })
      // Funmi can edit projects, but only in Parkview.
      await expect(
        w.client.projects.create(addProject(w.victoria.id, { managerMemberId: w.funmi.member.id })),
      ).rejects.toMatchObject({ data: { reason: 'manager_unavailable' } })
    }))

  it('leaves the manager empty when the creator may not manage projects', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const maker = await createCustomRole(tx, w.org, {
        name: 'Project clerk',
        permissions: { projects: ['view', 'create'] },
      })
      const clerk = await createMember(tx, w.org, { role: 'viewer', roleId: maker.id })
      const p = await w.as(clerk.user).projects.create(addProject(w.victoria.id))
      expect(p.manager).toBeNull()
      const areas = await tx.select().from(projectAreas).where(eq(projectAreas.projectId, p.id))
      expect(areas).toEqual([])
    }))

  it('denies a sales member and needs Land & title view to link parcels', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const grace = await createMember(tx, w.org, { role: 'sales' })
      await expect(
        w.as(grace.user).projects.create(addProject(w.victoria.id)),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', data: { reason: 'permission' } })
      const noLand = await createCustomRole(tx, w.org, {
        name: 'Builder',
        permissions: { projects: ['view', 'create', 'edit'] },
      })
      const builder = await createMember(tx, w.org, { role: 'viewer', roleId: noLand.id })
      const plot = await createParcel(tx, w.org, { entityId: w.victoria.id })
      await expect(
        w.as(builder.user).projects.create(addProject(w.victoria.id, { parcelIds: [plot.id] })),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', data: { reason: 'permission' } })
    }))
})
