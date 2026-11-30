import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, projects } from '@/db/schema'
import { archiveParcel } from '@/modules/land/parcel-changes.service'
import { parcelDetail } from '@/modules/land/parcel-read'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createEntity,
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
