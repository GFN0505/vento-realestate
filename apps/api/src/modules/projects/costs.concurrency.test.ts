import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { qualified } from '@/db/qualified'
import { boqItems, projectPhases } from '@/db/schema'
import { uniqueSuffix } from '@/test/db'
import {
  createEntity,
  createMaterial,
  createMember,
  createOrganization,
  createProject,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'

// Real commits on separate pool connections: one transaction can't show two requests racing, and
// the deferred budget check only runs at a real commit. Each test makes its own organization.

async function freshOrg() {
  const org = await createOrganization(db, { name: `Race costs ${uniqueSuffix()}`.slice(0, 80) })
  const entity = await createEntity(db, org, { name: 'Victoria Gardens Dev. Ltd' })
  const kunle = await createMember(db, org, { role: 'project_manager', name: 'Kunle Ojo' })
  const client = (user = kunle.user) => clientAs(db, user, { activeOrganizationId: org.id }).client
  return { org, entity, kunle, client }
}

const outcome = (r: PromiseSettledResult<unknown>) =>
  r.status === 'fulfilled'
    ? 'ok'
    : `${(r.reason as { code?: string }).code}:${(r.reason as { data?: { reason?: string } }).data?.reason ?? ''}`

describe('the BoQ under concurrent requests', () => {
  it('serialises writes on one project, so every phase budget is its items’ sum at commit', async () => {
    const w = await freshOrg()
    const project = await createProject(db, w.org, {
      entityId: w.entity.id,
      status: 'in_construction',
    })
    const add = (phase: 'superstructure' | 'roofing', n: number) =>
      w.client().projects.boq.addItem({
        projectId: project.id,
        phaseId: project.phaseOf(phase).id,
        description: `Item ${n}`,
        unit: 'bag',
        quantity: String(n),
        rate: '8600.50',
      })
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, (_, i) => add(i % 2 ? 'roofing' : 'superstructure', i + 1)),
    )
    expect(results.map(outcome)).toEqual(Array(8).fill('ok'))
    const rows = await db
      .select({
        phase: projectPhases.phase,
        budget: projectPhases.budget,
        summed: sql<string>`(select coalesce(sum(b.amount), 0)::numeric(14, 2)::text
          from boq_items b where b.phase_id = ${qualified(projectPhases.id)})`,
      })
      .from(projectPhases)
      .where(eq(projectPhases.projectId, project.id))
    for (const r of rows)
      expect({ phase: r.phase, budget: r.budget }).toEqual({ phase: r.phase, budget: r.summed })
    const [count] = await db
      .select({
        n: sql<number>`count(*)::int`,
        orders: sql<number>`count(distinct ${boqItems.sortOrder})::int`,
      })
      .from(boqItems)
      .where(
        and(
          eq(boqItems.projectId, project.id),
          eq(boqItems.phaseId, project.phaseOf('roofing').id),
        ),
      )
    // Positions never collide: each write appended under the project's lock.
    expect(count).toEqual({ n: 4, orders: 4 })
  })

  it('lets exactly one of an item write and the project archive win', async () => {
    const w = await freshOrg()
    for (let i = 0; i < 4; i++) {
      const project = await createProject(db, w.org, {
        entityId: w.entity.id,
        name: `Race estate ${i}`,
        status: 'in_construction',
      })
      const [added, archived] = await Promise.allSettled([
        w.client().projects.boq.addItem({
          projectId: project.id,
          phaseId: project.phaseOf('roofing').id,
          description: 'Roofing sheet',
          unit: 'm²',
          quantity: '10',
          rate: '1000',
        }),
        w.client(w.org.owner).projects.archive({ id: project.id }),
      ])
      // The archive always lands; the add either committed first or saw the archive.
      expect(outcome(archived)).toBe('ok')
      expect(['ok', 'CONFLICT:project_archived']).toContain(outcome(added))
    }
  })

  it('keeps a material’s unit while a link to it commits', async () => {
    const w = await freshOrg()
    const project = await createProject(db, w.org, {
      entityId: w.entity.id,
      status: 'in_construction',
    })
    const sand = await createMaterial(db, w.org, { name: `Sand ${uniqueSuffix()}`, unit: 'trip' })
    const [linked, changed] = await Promise.allSettled([
      w.client().projects.boq.addItem({
        projectId: project.id,
        phaseId: project.phaseOf('substructure').id,
        description: 'Sharp sand',
        unit: 'trip',
        quantity: '4',
        rate: '180000',
        materialId: sand.id,
      }),
      w.client(w.org.owner).projects.materials.update({
        id: sand.id,
        expectedVersion: 1,
        unit: 'tonne',
      }),
    ])
    // Whichever runs first, the other sees it: never a trip item linked to a tonne material.
    expect([
      ['ok', 'CONFLICT:unit_in_use'],
      ['CONFLICT:unit_mismatch', 'ok'],
    ]).toContainEqual([outcome(linked), outcome(changed)])
  })
})
