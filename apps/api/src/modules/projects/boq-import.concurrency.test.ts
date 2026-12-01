import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { qualified } from '@/db/qualified'
import { projectPhases } from '@/db/schema'
import { uniqueSuffix } from '@/test/db'
import { createEntity, createMember, createOrganization, createProject } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { stage } from './boq-import.test-world'

// Real commits on separate pool connections: an Import racing other writes on its project.

async function freshOrg() {
  const org = await createOrganization(db, { name: `Race imports ${uniqueSuffix()}`.slice(0, 80) })
  const entity = await createEntity(db, org, { name: 'Victoria Gardens Dev. Ltd' })
  const kunle = await createMember(db, org, { role: 'project_manager', name: 'Kunle Ojo' })
  const client = (user = kunle.user) => clientAs(db, user, { activeOrganizationId: org.id }).client
  return { org, entity, kunle, client }
}

const outcome = (r: PromiseSettledResult<unknown>) =>
  r.status === 'fulfilled'
    ? 'ok'
    : `${(r.reason as { code?: string }).code}:${(r.reason as { data?: { reason?: string } }).data?.reason ?? ''}`

const FILE = [
  { description: 'Bill No. 3: Frame' },
  ...Array.from({ length: 40 }, (_, i) => ({
    description: `Column ${i + 1}`,
    unit: 'nr',
    quantity: '3',
    rate: '1000.50',
  })),
]

describe('Import under concurrent requests', () => {
  it('keeps every phase budget equal to its items when an Import races an Add item', async () => {
    const w = await freshOrg()
    const project = await createProject(db, w.org, {
      entityId: w.entity.id,
      status: 'in_construction',
    })
    const jobId = await stage(w.client(), project.id, FILE)
    await w.client().projects.boqImport.check({ jobId })
    const [imported, added] = await Promise.allSettled([
      w.client().projects.boqImport.commit({ jobId }),
      w.client(w.org.owner).projects.boq.addItem({
        projectId: project.id,
        phaseId: project.phaseOf('superstructure').id,
        description: 'By hand',
        unit: 'nr',
        quantity: '1',
        rate: '7',
      }),
    ])
    expect([outcome(imported), outcome(added)]).toEqual(['ok', 'ok'])
    const rows = await db
      .select({
        budget: projectPhases.budget,
        summed: sql<string>`(select coalesce(sum(b.amount), 0)::numeric(14, 2)::text
          from boq_items b where b.phase_id = ${qualified(projectPhases.id)})`,
      })
      .from(projectPhases)
      .where(eq(projectPhases.projectId, project.id))
    for (const r of rows) expect(r.budget).toBe(r.summed)
    // 40 × 3 × 1,000.50 + 7.
    expect(rows.some((r) => r.budget === '120067.00')).toBe(true)
  })

  it('lets exactly one of an Import and the project archive win', async () => {
    const w = await freshOrg()
    for (let i = 0; i < 3; i++) {
      const project = await createProject(db, w.org, {
        entityId: w.entity.id,
        name: `Race estate ${i}`,
        status: 'in_construction',
      })
      const jobId = await stage(w.client(), project.id, FILE)
      const [imported, archived] = await Promise.allSettled([
        w.client().projects.boqImport.commit({ jobId }),
        w.client(w.org.owner).projects.archive({ id: project.id }),
      ])
      expect(outcome(archived)).toBe('ok')
      expect(['ok', 'CONFLICT:project_archived']).toContain(outcome(imported))
    }
  })

  it('never deadlocks a new start against an Import on the same project: both lock the project first', async () => {
    const w = await freshOrg()
    for (let i = 0; i < 4; i++) {
      const project = await createProject(db, w.org, {
        entityId: w.entity.id,
        name: `Start race ${i}`,
        status: 'in_construction',
      })
      const jobId = await stage(w.client(), project.id, FILE)
      await w.client().projects.boqImport.check({ jobId })
      const [imported, started] = await Promise.allSettled([
        w.client().projects.boqImport.commit({ jobId }),
        stage(w.client(), project.id, FILE.slice(0, 2), { sha: 'b'.repeat(64) }),
      ])
      // The start replaces the caller's staged job when it wins first; otherwise both land.
      expect(outcome(started)).toBe('ok')
      expect(['ok', 'CONFLICT:job_not_staged']).toContain(outcome(imported))
      // Cancel the new one, so the next round stays inside the 3-waiting limit.
      if (started.status === 'fulfilled') {
        await w.client().projects.boqImport.discard({ jobId: started.value })
      }
    }
  })
})
