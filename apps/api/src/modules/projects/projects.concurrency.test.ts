import { createProjectInput } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { uniqueSuffix } from '@/test/db'
import {
  contextFor,
  createEntity,
  createMember,
  createOrganization,
  createParcel,
  createProject,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { loadProject } from './project-access'
import { createProject as createProjectService } from './project-create.service'
import { addProject } from './projects.test-world'

// Real commits on separate pool connections: one transaction can't show two requests racing.
// Each test makes its own organization, so the rows it leaves never meet another test's.

async function freshOrg(planKey?: string) {
  const org = await createOrganization(db, {
    name: `Race projects ${uniqueSuffix()}`.slice(0, 80),
    ...(planKey && { planKey }),
  })
  const entity = await createEntity(db, org, { name: 'Victoria Gardens Dev. Ltd' })
  const kunle = await createMember(db, org, { role: 'project_manager', name: 'Kunle Ojo' })
  const client = (user = kunle.user) => clientAs(db, user, { activeOrganizationId: org.id }).client
  return { org, entity, kunle, client }
}

const outcome = (r: PromiseSettledResult<unknown>) =>
  r.status === 'fulfilled'
    ? 'ok'
    : `${(r.reason as { code?: string }).code}:${(r.reason as { data?: { reason?: string } }).data?.reason ?? ''}`

describe('projects under concurrent requests', () => {
  it('lets exactly one of a link and a Land archive of the same parcel win, whichever runs first', async () => {
    const w = await freshOrg()
    const results = new Set<string>()
    for (let i = 0; i < 6; i++) {
      const parcel = await createParcel(db, w.org, {
        entityId: w.entity.id,
        name: `Race plot ${i}`,
      })
      const project = await createProject(db, w.org, {
        entityId: w.entity.id,
        name: `Race estate ${i}`,
      })
      const [linked, archived] = await Promise.allSettled([
        w.client().projects.parcels.link({ projectId: project.id, parcelId: parcel.id }),
        w.client(w.org.owner).land.parcels.archive({ id: parcel.id }),
      ])
      const pair = [outcome(linked), outcome(archived)]
      expect([
        ['ok', 'CONFLICT:on_open_project'],
        ['NOT_FOUND:', 'ok'],
      ]).toContainEqual(pair)
      results.add(pair.join(' '))
    }
    expect(results.size).toBeGreaterThan(0)
  })

  it('makes the second of two progress saves stale', async () => {
    const w = await freshOrg()
    const project = await createProject(db, w.org, {
      entityId: w.entity.id,
      status: 'in_construction',
    })
    const phaseId = project.phaseOf('site_prep').id
    const save = (percent: number) =>
      w.client().projects.progress.update({
        projectId: project.id,
        expectedPlanVersion: 1,
        phases: [{ phaseId, percent }],
      })
    const results = await Promise.allSettled([save(10), save(15)])
    expect(results.map(outcome).sort()).toEqual(['CONFLICT:stale', 'ok'])
  })

  it('refuses one of two creates at the plan limit', async () => {
    const w = await freshOrg('starter')
    const ctx = await contextFor(db, w.org.owner, w.org)
    const make = (name: string) =>
      createProjectService(ctx, createProjectInput.parse(addProject(w.entity.id, { name })))
    const results = await Promise.allSettled([make('Estate one'), make('Estate two')])
    expect(results.map(outcome).sort()).toEqual(['FORBIDDEN:plan_limit', 'ok'])
  })

  it('makes archiving a company wait for a write holding one of its projects', async () => {
    const w = await freshOrg()
    const spv = await createEntity(db, w.org, { name: 'Parkview Residences SPV Ltd' })
    const project = await createProject(db, w.org, { entityId: spv.id })
    const ctx = await contextFor(db, w.org.owner, w.org)
    let archive: Promise<string> | undefined
    const order: string[] = []
    await db.transaction(async (tx) => {
      await loadProject(tx, ctx, project.id, { lock: true })
      archive = w
        .client(w.org.owner)
        .entities.archive({ id: spv.id })
        .then(() => {
          order.push('archived')
          return 'ok'
        })
      // Long enough for an unblocked archive to commit; a blocked one can't.
      await new Promise((resolve) => setTimeout(resolve, 300))
      order.push('write committed')
    })
    expect(await archive).toBe('ok')
    expect(order).toEqual(['write committed', 'archived'])
  })
})
