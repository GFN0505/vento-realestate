import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, projects } from '@/db/schema'
import { getChecklist } from '@/modules/checklist/checklist.service'
import { archiveParcel } from '@/modules/land/parcel-changes.service'
import { parcelDetail } from '@/modules/land/parcel-read'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createEntity,
  createMember,
  createOrganization,
  createParcel,
  createProject,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'
import {
  projectCalls as calls,
  type ProjectsClient,
  projectsWorld,
  projectFixture as target,
} from './projects.test-world'

// Company scope (projectScope) on every id-taking procedure, and the feature gate on all of them.

describe('projects scope', () => {
  it('answers NOT_FOUND to Funmi (Parkview only) for everything of Victoria Gardens, writing nothing', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const ids = await target(tx, w.org, w.victoria.id)
      const before = await tx.select().from(projects).where(eq(projects.organizationId, w.org.id))
      const audit = (
        await tx.select().from(auditEvents).where(eq(auditEvents.organizationId, w.org.id))
      ).length
      const funmi = w.as(w.funmi.user)
      for (const [name, call] of calls(ids)) {
        await expect(call(funmi), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      expect(await tx.select().from(projects).where(eq(projects.organizationId, w.org.id))).toEqual(
        before,
      )
      expect(
        (await tx.select().from(auditEvents).where(eq(auditEvents.organizationId, w.org.id)))
          .length,
      ).toBe(audit)
    }))

  it('shows Halima (limited to Victoria Gardens Phase 2) only her project, and NOT_FOUND for the rest, writing nothing', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const mine = await createProject(tx, w.org, {
        entityId: w.victoria.id,
        name: 'Victoria Gardens Phase 2',
        status: 'in_construction',
      })
      const halima = await createMember(tx, w.org, {
        role: 'project_manager',
        name: 'Halima Yusuf',
        projectIds: [mine.id],
      })
      // Another project of her own company, and one of another company.
      const sameCompany = await target(tx, w.org, w.victoria.id, 'Victoria Gardens Phase 3')
      const otherCompany = await target(tx, w.org, w.parkview.id, 'Parkview Phase 1')
      const before = await tx.select().from(projects).where(eq(projects.organizationId, w.org.id))
      const audit = (
        await tx.select().from(auditEvents).where(eq(auditEvents.organizationId, w.org.id))
      ).length
      const client = w.as(halima.user)
      for (const ids of [sameCompany, otherCompany]) {
        for (const [name, call] of calls(ids)) {
          await expect(call(client), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
        }
      }
      expect(await tx.select().from(projects).where(eq(projects.organizationId, w.org.id))).toEqual(
        before,
      )
      expect(
        (await tx.select().from(auditEvents).where(eq(auditEvents.organizationId, w.org.id)))
          .length,
      ).toBe(audit)
      const names = ['Victoria Gardens Phase 2']
      expect((await client.projects.list({})).items.map((p) => p.name)).toEqual(names)
      expect((await client.projects.list({ entityId: w.victoria.id })).total).toBe(1)
      expect((await client.projects.options({})).items.map((p) => p.name)).toEqual(names)
      const home = await client.projects.home({ view: 'pm' })
      expect(home.hasProjects).toBe(true)
      expect(JSON.stringify(home)).not.toMatch(/Phase 3|Parkview Phase 1/)
      expect((await client.projects.get({ id: mine.id })).name).toBe('Victoria Gardens Phase 2')
    }))

  it('ticks and names the setup checklist’s first project only within an admin’s project limit', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      // The organization's first project, outside the limit.
      await target(tx, w.org, w.victoria.id, 'Victoria Gardens Phase 3')
      const mine = await createProject(tx, w.org, {
        entityId: w.victoria.id,
        name: 'Victoria Gardens Phase 2',
      })
      const admin = await createMember(tx, w.org, { role: 'admin', projectIds: [mine.id] })
      const { items } = await getChecklist(await contextFor(tx, admin.user, w.org))
      expect(items.find((i) => i.key === 'first_project')).toEqual({
        key: 'first_project',
        done: true,
        detail: 'Victoria Gardens Phase 2',
      })
    }))

  it('answers NOT_FOUND to every procedure when Projects isn’t available', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx, { planKey: 'starter' })
      const entity = await createEntity(tx, org)
      const ids = await target(tx, org, entity.id)
      const { client } = clientAs(tx, org.owner)
      const listing: [string, (c: ProjectsClient) => Promise<unknown>][] = [
        ['list', (c) => c.projects.list({})],
        ['options', (c) => c.projects.options({})],
        ['nameTaken', (c) => c.projects.nameTaken({ name: 'x' })],
        ['home', (c) => c.projects.home({ view: 'pm' })],
        [
          'create',
          (c) =>
            c.projects.create({
              name: 'Estate',
              entityId: entity.id,
              type: 'apartments',
              state: 'Lagos',
              lga: 'Epe',
            }),
        ],
      ]
      for (const [name, call] of [...listing, ...calls(ids)]) {
        await expect(call(client), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
    }))

  it('counts only open projects in companies the viewer can’t see on the parcel, never naming them', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const parcel = await createParcel(tx, w.org, { entityId: w.parkview.id })
      const on = { parcelIds: [parcel.id] }
      await createProject(tx, w.org, { ...on, entityId: w.parkview.id, name: 'Parkview Ph 1' })
      const victoria = { ...on, entityId: w.victoria.id }
      await createProject(tx, w.org, { ...victoria, name: 'VG open', status: 'in_construction' })
      await createProject(tx, w.org, { ...victoria, name: 'VG handed over', status: 'handed_over' })
      await createProject(tx, w.org, { ...victoria, name: 'VG archived', archived: true })
      const detail = await parcelDetail(tx, await w.ctxOf(w.funmi.user), parcel.id)
      expect(detail.projects?.map((p) => p.name)).toEqual(['Parkview Ph 1'])
      expect(detail.hiddenProjects).toBe(1)
    }))

  it('leaves Land as before Projects when it isn’t available: no projects on the parcel, archive allowed', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx, { planKey: 'starter' })
      const entity = await createEntity(tx, org)
      const parcel = await createParcel(tx, org, { entityId: entity.id })
      await createProject(tx, org, { entityId: entity.id, parcelIds: [parcel.id] })
      const ctx = await contextFor(tx, org.owner, org)
      expect(ctx.features.has('projects')).toBe(false)
      const detail = await parcelDetail(tx, ctx, parcel.id)
      expect({ projects: detail.projects, hidden: detail.hiddenProjects }).toEqual({
        projects: [],
        hidden: 0,
      })
      expect((await archiveParcel(ctx, parcel.id)).archivedAt).not.toBeNull()
    }))
})
