import { DEFAULT_PHASE_WEIGHTS, Decimal, projectCompletion, toMoneyString } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { listBoqImports } from '@/modules/projects/boq-import.service'
import { boqSummary } from '@/modules/projects/boq-read'
import { budgetView } from '@/modules/projects/budget.service'
import { listMaterials, materialDetail } from '@/modules/projects/materials.service'
import { loadProject } from '@/modules/projects/project-access'
import { listProjects } from '@/modules/projects/projects.service'
import { projectsHome } from '@/modules/projects/projects-home.service'
import { createMemoryStorage } from '@/storage/memory-driver'
import { withRollback } from '@/test/db'
import { contextFor, createEntity, createMember, createOrganization } from '@/test/factories'
import type { DbOrTx } from './client'
import { approvalRequests, materialRates, materials, projects } from './schema'
import { seedCosts } from './seed-costs'
import { seedLand } from './seed-land'
import { seedProjects } from './seed-projects'

// The seed at any hour: the run's clock is pinned to the small hours and to the evening in
// Lagos, so nothing depends on when the test runs.
const NIGHT = new Date('2026-11-30T23:30:00Z')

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
  const seeded = await seedProjects(tx, {
    organizationId: org.id,
    companies,
    manager: kunle.user,
    storage,
  })
  const vg = seeded.find((p) => p.name === 'Victoria Gardens Phase 2')?.id ?? ''
  const halima = await createMember(tx, org, {
    role: 'project_manager',
    name: 'Halima Yusuf',
    projectIds: [vg],
  })
  const id = (name: string) => seeded.find((p) => p.name === name)?.id ?? ''
  const input = { organizationId: org.id, kunle: kunle.user, owner: org.owner, storage, now: NIGHT }
  return { org, kunle, halima, storage, input, id }
}

describe('seedCosts', { timeout: 30_000 }, () => {
  it('seeds the library and two BoQs to the kobo, keeping seeded progress', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      // Parkview's 40 and Abuja Heights' 40 by hand; Victoria Gardens' 612 imported, plus one revision.
      expect(await seedCosts(tx, w.input)).toEqual({ materials: 7, rates: 43, items: 693 })
      const ctx = await contextFor(tx, w.kunle.user, w.org, w.storage)
      const parkview = await boqSummary(tx, ctx, w.id('Parkview Residences'))
      const abuja = await boqSummary(tx, ctx, w.id('Abuja Heights'))
      expect(parkview).toMatchObject({ total: '1600000000.00', itemCount: 40 })
      expect(abuja).toMatchObject({ total: '420000000.00', itemCount: 40 })
      for (const [summary, total] of [
        [parkview, '1600000000'],
        [abuja, '420000000'],
      ] as const) {
        expect(Object.fromEntries(summary.phases.map((p) => [p.phase, p.budget]))).toEqual(
          Object.fromEntries(
            Object.entries(DEFAULT_PHASE_WEIGHTS).map(([phase, weight]) => [
              phase,
              toMoneyString(new Decimal(total).times(weight).div(100)),
            ]),
          ),
        )
      }
      // Proportional budgets keep the default weights' numbers.
      const list = await listProjects(ctx, {
        page: 1,
        pageSize: 25,
        filter: 'all',
        sort: 'name',
        dir: 'asc',
      })
      expect(
        Object.fromEntries(list.items.map((p) => [p.name, [p.progressPercent, p.budget]])),
      ).toEqual({
        'Abuja Heights': ['0.00', '420000000.00'],
        'Lekki Pearl': ['12.50', '0.00'],
        'Parkview Residences': ['81.00', '1600000000.00'],
        'Victoria Gardens Phase 2': ['46.00', '3100000000.00'],
      })
    }))

  it('keeps Parkview’s original budget at Start construction, and none for Abuja Heights', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await seedCosts(tx, w.input)
      const ctx = await contextFor(tx, w.kunle.user, w.org, w.storage)
      const parkview = await boqSummary(tx, ctx, w.id('Parkview Residences'))
      // No revision yet: the web shows "Revised from" only when they differ.
      expect(parkview.originalTotal).toBe(parkview.total)
      expect((await boqSummary(tx, ctx, w.id('Abuja Heights'))).originalTotal).toBeNull()
      const [row] = await tx
        .select({ status: projects.status })
        .from(projects)
        .where(eq(projects.id, w.id('Parkview Residences')))
      expect(row?.status).toBe('in_construction')
      // At today's rates: cement, rebar, granite, sand, blocks and roofing up; diesel down.
      expect(parkview.atTodayRates).toBe('63700000.00')
    }))

  it('imports Victoria Gardens Phase 2’s 612 items, keeps ₦3,050,000,000, and revises to ₦3.1bn', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await seedCosts(tx, w.input)
      const vg = w.id('Victoria Gardens Phase 2')
      const kunle = await contextFor(tx, w.kunle.user, w.org, w.storage)
      const summary = await boqSummary(tx, kunle, vg)
      expect(summary).toMatchObject({
        total: '3100000000.00',
        originalTotal: '3050000000.00',
        itemCount: 613,
      })
      // The default proportions again (₦3.1bn split 5/15/30/10/15/15/7/3), so 46% holds.
      expect(Object.fromEntries(summary.phases.map((p) => [p.phase, p.budget]))).toEqual({
        site_prep: '155000000.00',
        substructure: '465000000.00',
        superstructure: '930000000.00',
        roofing: '310000000.00',
        mep: '465000000.00',
        finishing: '465000000.00',
        external_works: '217000000.00',
        handover: '93000000.00',
      })
      // The ₦50m revision went through projects.boq.change: Kunle asked, Olumide approved.
      const [revision] = await tx
        .select({ status: approvalRequests.status, makerName: approvalRequests.makerName })
        .from(approvalRequests)
        .where(
          and(
            eq(approvalRequests.organizationId, w.org.id),
            eq(approvalRequests.actionKey, 'projects.boq.change'),
          ),
        )
      expect(revision).toEqual({ status: 'approved', makerName: 'Kunle Ojo' })
      expect(
        (await budgetView(tx, kunle, await loadProject(tx, kunle, vg))).baselines,
      ).toMatchObject([{ version: 1, trigger: 'kept_by_person', total: '3050000000.00' }])
      const history = await listBoqImports(kunle, { projectId: vg, page: 1, pageSize: 10 })
      // Imported 60 days ago: Undo has expired.
      expect(history.items).toEqual([
        expect.objectContaining({
          fileName: 'VG2-BoQ-rev3.xlsx',
          status: 'imported',
          itemCount: 612,
          canUndo: false,
          editedSince: 0,
        }),
      ])
    }))

  it('weights the MD’s Project completion by budget: 43.00%, read as 43%', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await seedCosts(tx, w.input)
      const home = await projectsHome(await contextFor(tx, w.org.owner, w.org, w.storage), {
        view: 'executive',
      })
      const expected = projectCompletion([
        { percent: '46.00', budget: '3100000000.00' },
        { percent: '81.00', budget: '1600000000.00' },
        { percent: '12.50', budget: '0.00' },
        { percent: '0.00', budget: '420000000.00' },
      ])
      expect(home.executive?.completion).toMatchObject({
        percent: expected.percent,
        active: 4,
        weightedBy: 'budget',
      })
      expect(home.executive?.completion.percent).toBe('43.00')
      expect(home.executive?.budget?.items.map((i) => [i.name, i.budget, i.originalTotal])).toEqual(
        [
          ['Victoria Gardens Phase 2', '3100000000.00', '3050000000.00'],
          ['Parkview Residences', '1600000000.00', '1600000000.00'],
          ['Abuja Heights', '420000000.00', null],
        ],
      )
    }))

  it('ends cement at ₦9,800 with one withdrawn rate, and shows Halima only her project’s effect', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await seedCosts(tx, w.input)
      const owner = await contextFor(tx, w.org.owner, w.org, w.storage)
      const [cement] = await tx
        .select({ id: materials.id })
        .from(materials)
        .where(and(eq(materials.organizationId, w.org.id), eq(materials.name, 'Cement 42.5R')))
      const all = await materialDetail(tx, owner, cement?.id ?? '', '2026-12-01')
      expect(all).toMatchObject({
        latest: { rate: '9800.00', supplierName: 'Okafor Cement Depot' },
        boqRate: '8600.00',
        vsBoqPercent: '14.0',
      })
      expect(all.effect.map((e) => e.projectName)).toEqual([
        'Abuja Heights',
        'Parkview Residences',
        'Victoria Gardens Phase 2',
      ])
      const withdrawn = await tx
        .select({ reason: materialRates.withdrawnReason })
        .from(materialRates)
        .where(eq(materialRates.materialId, cement?.id ?? ''))
      expect(withdrawn.filter((r) => r.reason).map((r) => r.reason)).toEqual([
        'Typed 98,000 for 9,800',
      ])
      const halima = await contextFor(tx, w.halima.user, w.org, w.storage)
      const hers = await materialDetail(tx, halima, cement?.id ?? '', '2026-12-01')
      expect(hers).toMatchObject({ latest: { rate: '9800.00' }, boqRate: '8600.00' })
      expect(hers.effect.map((e) => e.projectName)).toEqual(['Victoria Gardens Phase 2'])
      const page = await listMaterials(halima, { page: 1, pageSize: 25, archived: false })
      expect(page.total).toBe(7)
    }))

  it('runs again without a second material, rate or item', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await seedCosts(tx, w.input)
      expect(await seedCosts(tx, { ...w.input, now: new Date('2026-12-01T18:00:00Z') })).toEqual({
        materials: 0,
        rates: 0,
        items: 0,
      })
    }))
})
