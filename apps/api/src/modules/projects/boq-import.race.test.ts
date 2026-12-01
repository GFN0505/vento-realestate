import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { qualified } from '@/db/qualified'
import { boqItems, projectPhases } from '@/db/schema'
import { uniqueSuffix } from '@/test/db'
import { createEntity, createMember, createOrganization, createProject } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { stage } from './boq-import.test-world'

// Real commits on separate pool connections: the same job acted on twice at once.

async function freshOrg() {
  const org = await createOrganization(db, { name: `Race jobs ${uniqueSuffix()}`.slice(0, 80) })
  const entity = await createEntity(db, org, { name: 'Victoria Gardens Dev. Ltd' })
  const kunle = await createMember(db, org, { role: 'project_manager', name: 'Kunle Ojo' })
  const project = await createProject(db, org, { entityId: entity.id, status: 'in_construction' })
  const client = () => clientAs(db, kunle.user, { activeOrganizationId: org.id }).client
  return { org, project, client }
}

const outcome = (r: PromiseSettledResult<unknown>) =>
  r.status === 'fulfilled'
    ? 'ok'
    : `${(r.reason as { code?: string }).code}:${(r.reason as { data?: { reason?: string } }).data?.reason ?? ''}`

const FILE = [
  { description: 'Bill No. 3: Frame' },
  ...Array.from({ length: 20 }, (_, i) => ({
    description: `Column ${i + 1}`,
    unit: 'nr',
    quantity: '3',
    rate: '1000.50',
  })),
]

const budgetsMatchItems = async (projectId: string) => {
  const rows = await db
    .select({
      budget: projectPhases.budget,
      summed: sql<string>`(select coalesce(sum(b.amount), 0)::numeric(14, 2)::text
        from boq_items b where b.phase_id = ${qualified(projectPhases.id)})`,
    })
    .from(projectPhases)
    .where(eq(projectPhases.projectId, projectId))
  for (const r of rows) expect(r.budget).toBe(r.summed)
}

describe('the same import acted on twice at once', () => {
  it('imports once when two Imports of one job race, and refuses the other', async () => {
    const w = await freshOrg()
    const jobId = await stage(w.client(), w.project.id, FILE)
    await w.client().projects.boqImport.check({ jobId })
    const results = await Promise.allSettled([
      w.client().projects.boqImport.commit({ jobId }),
      w.client().projects.boqImport.commit({ jobId }),
    ])
    expect(results.map(outcome).sort()).toEqual(['CONFLICT:job_not_staged', 'ok'])
    const items = await db.select().from(boqItems).where(eq(boqItems.projectId, w.project.id))
    expect(items).toHaveLength(20)
    await budgetsMatchItems(w.project.id)
  })

  it('undoes once when two Undos race, and the loser is told it was undone', async () => {
    const w = await freshOrg()
    const jobId = await stage(w.client(), w.project.id, FILE)
    await w.client().projects.boqImport.check({ jobId })
    await w.client().projects.boqImport.commit({ jobId })
    const results = await Promise.allSettled([
      w.client().projects.boqImport.undo({ jobId }),
      w.client().projects.boqImport.undo({ jobId }),
    ])
    expect(results.map(outcome).sort()).toEqual(['CONFLICT:already_undone', 'ok'])
    expect(await db.select().from(boqItems).where(eq(boqItems.projectId, w.project.id))).toEqual([])
    await budgetsMatchItems(w.project.id)
  })

  it('leaves no item and matching budgets when an Undo races an edit of one of its items', async () => {
    const w = await freshOrg()
    const jobId = await stage(w.client(), w.project.id, FILE)
    await w.client().projects.boqImport.check({ jobId })
    await w.client().projects.boqImport.commit({ jobId })
    const [item] = await db.select().from(boqItems).where(eq(boqItems.projectId, w.project.id))
    const [undone, edited] = await Promise.allSettled([
      w.client().projects.boqImport.undo({ jobId }),
      w.client().projects.boq.updateItem({ id: item?.id ?? '', expectedVersion: 1, quantity: '9' }),
    ])
    expect(outcome(undone)).toBe('ok')
    expect(['ok', 'NOT_FOUND:']).toContain(outcome(edited))
    expect(await db.select().from(boqItems).where(eq(boqItems.projectId, w.project.id))).toEqual([])
    await budgetsMatchItems(w.project.id)
  })
})
