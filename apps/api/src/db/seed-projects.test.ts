import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { projectDetail } from '@/modules/projects/project-read'
import { listProjects } from '@/modules/projects/projects.service'
import { projectsHome } from '@/modules/projects/projects-home.service'
import { createMemoryStorage } from '@/storage/memory-driver'
import { withRollback } from '@/test/db'
import { contextFor, createEntity, createMember, createOrganization } from '@/test/factories'
import type { DbOrTx } from './client'
import { projects } from './schema'
import { seedLand } from './seed-land'
import { seedProjects } from './seed-projects'

async function world(tx: DbOrTx) {
  const org = await createOrganization(tx)
  const company = async (name: string) => {
    const e = await createEntity(tx, org, { name })
    return { id: e.id, name: e.name }
  }
  const companies = {
    victoria: await company('Victoria Gardens Dev. Ltd'),
    parkview: await company('Parkview Residences SPV Ltd'),
    lekki: await company('Lekki Pearl Estates Ltd'),
  }
  const ngozi = await createMember(tx, org, { role: 'land_legal', name: 'Ngozi Adeyemi' })
  const aisha = await createMember(tx, org, { role: 'finance', name: 'Aisha Bello' })
  const kunle = await createMember(tx, org, { role: 'project_manager', name: 'Kunle Ojo' })
  await seedDefaultRules(tx, org.id, org.ownerMemberId)
  const storage = createMemoryStorage()
  await seedLand(tx, {
    organizationId: org.id,
    companies,
    officer: ngozi.user,
    approvers: { finance: aisha.user, owner: org.owner },
    storage,
  })
  const input = { organizationId: org.id, companies, manager: kunle.user, storage }
  return { org, kunle, storage, input }
}

describe('seedProjects', { timeout: 30_000 }, () => {
  it('seeds the four golden-thread projects with the board’s numbers', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const seeded = await seedProjects(tx, w.input)
      expect(seeded.map((p) => p.name)).toEqual([
        'Victoria Gardens Phase 2',
        'Parkview Residences',
        'Lekki Pearl',
        'Abuja Heights',
      ])
      const ctx = await contextFor(tx, w.kunle.user, w.org, w.storage)
      const list = await listProjects(ctx, {
        page: 1,
        pageSize: 25,
        filter: 'all',
        sort: 'name',
        dir: 'asc',
      })
      // "4 projects · 3 in construction · 1 in planning · 1 behind"
      expect(list.counts).toEqual({ active: 4, inConstruction: 3, planning: 1, behind: 1 })
      expect(Object.fromEntries(list.items.map((p) => [p.name, p.progressPercent]))).toEqual({
        'Abuja Heights': '0.00',
        'Lekki Pearl': '12.50',
        'Parkview Residences': '81.00',
        'Victoria Gardens Phase 2': '46.00',
      })
      const vg = seeded[0]?.id ?? ''
      const detail = await projectDetail(tx, ctx, vg)
      expect(detail).toMatchObject({
        status: 'in_construction',
        plannedUnits: 60,
        schedule: { behind: true, daysBehind: 12 },
        manager: { name: 'Kunle Ojo' },
        parcels: {
          items: [{ reference: 'P-0009', name: 'Victoria Gardens tract' }],
          hiddenCount: 0,
        },
        banners: [],
      })
      expect(detail.areas.map((a) => a.name)).toEqual(['Block A', 'Block B', 'Block C'])
      const done = detail.milestones.filter((m) => m.status === 'done')
      expect(done.map((m) => m.evidence.length)).toEqual([1, 1])
    }))

  it('shows Land’s banners: rose for Abuja Heights, amber for Parkview, none for Lekki Pearl', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const seeded = await seedProjects(tx, w.input)
      const ctx = await contextFor(tx, w.kunle.user, w.org, w.storage)
      const banners = async (name: string) =>
        (await projectDetail(tx, ctx, seeded.find((p) => p.name === name)?.id ?? '')).banners.map(
          (b) => [b.kind, b.encumbranceType],
        )
      expect(await banners('Abuja Heights')).toEqual([['blocked', 'caveat']])
      expect(await banners('Parkview Residences')).toEqual([['encumbered', 'mortgage']])
      expect(await banners('Lekki Pearl')).toEqual([])
      const home = await projectsHome(await contextFor(tx, w.org.owner, w.org, w.storage), {
        view: 'executive',
      })
      // Before slice 3's BoQs (seed-costs.ts): the plain mean of 46, 81, 12.5 and 0.
      expect(home.executive?.completion).toEqual({
        percent: '34.88',
        active: 4,
        behind: 1,
        weightedBy: 'default',
      })
      expect(home.executive?.attention.items.map((i) => i.projectName)).toEqual([
        'Victoria Gardens Phase 2',
      ])
    }))

  it('runs again without a second project', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await seedProjects(tx, w.input)
      expect(await seedProjects(tx, w.input)).toEqual([])
      const rows = await tx.select().from(projects).where(eq(projects.organizationId, w.org.id))
      expect(rows).toHaveLength(4)
    }))
})
