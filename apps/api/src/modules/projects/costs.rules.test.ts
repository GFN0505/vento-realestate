import { lineAmount, sumMoney } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { qualified } from '@/db/qualified'
import { boqItems, projectPhases } from '@/db/schema'
import { isGuardViolation } from '@/lib/errors'
import { uniqueSuffix, withRollback } from '@/test/db'
import {
  archiveEntityRow,
  createBoqItem,
  createEntity,
  createMember,
  createOrganization,
  createProject,
} from '@/test/factories'
import { refreshBudgets, refreshProgress } from './budget-writes'
import { checkBudgetsNow, costsWorld, itemInput, ran } from './costs.test-world'

// Gaps the first pass left (plan §12): money to the kobo through the services, archived-project
// refusals on every write, the baseline's edges, budget weights with a rate-only BoQ, and the
// deferred budget check at a real commit.

describe('BoQ money', () => {
  it.each([
    ['0.005', '1', '0.01'],
    ['1.500', '0.01', '0.02'],
    ['0.333', '1000000.01', '333000.00'],
    ['2.499', '0.20', '0.50'],
    ['0.001', '0.49', '0.00'],
    ['11.000', '99999999.99', '1099999999.89'],
  ])('rounds %s × ₦%s to ₦%s half up, in the item and the phase budget', (quantity, rate, amount) =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const { item, summary } = await ran(
        w.client.projects.boq.addItem(itemInput(w.vg, { unit: 'bag', quantity, rate })),
      )
      expect(item.amount).toBe(amount)
      expect(summary.total).toBe(amount)
      await checkBudgetsNow(tx)
    }),
  )

  it('keeps phase and project totals equal to the kobo over 600 generated lines, and to a SQL sum', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      // A seeded linear generator: the same lines every run.
      let seed = 20261201
      const next = (n: number) => {
        seed = (seed * 1103515245 + 12345) % 2147483648
        return seed % n
      }
      const phases = ['site_prep', 'substructure', 'superstructure', 'roofing'] as const
      const amounts: string[] = []
      const rows: (typeof boqItems.$inferInsert)[] = []
      for (let i = 0; i < 600; i++) {
        const quantity = `${1 + next(500)}.${String(next(1000)).padStart(3, '0')}`
        const rate = `${next(1_000_000)}.${String(next(100)).padStart(2, '0')}`
        amounts.push(lineAmount(quantity, rate))
        rows.push({
          organizationId: w.org.id,
          projectId: w.vg.id,
          phaseId: w.vg.phaseOf(phases[i % phases.length] ?? 'roofing').id,
          description: `Line ${i}`,
          unit: 'bag',
          quantity,
          rate,
          amount: lineAmount(quantity, rate),
          sortOrder: i + 1,
          createdByUserId: w.org.owner.id,
        })
      }
      await tx.insert(boqItems).values(rows)
      const ctx = { organizationId: w.org.id }
      await refreshBudgets(
        tx,
        ctx,
        w.vg.id,
        phases.map((p) => w.vg.phaseOf(p).id),
      )
      await refreshProgress(tx, ctx, w.vg.id)
      const page = await w.client.projects.boq.list({ projectId: w.vg.id, pageSize: 1 })
      expect(page.summary.total).toBe(sumMoney(amounts))
      expect(sumMoney(page.summary.phases.map((p) => p.budget))).toBe(page.summary.total)
      const [row] = await tx
        .select({ total: sql<string>`sum(${boqItems.amount})::numeric(14, 2)::text` })
        .from(boqItems)
        .where(eq(boqItems.projectId, w.vg.id))
      expect(page.summary.total).toBe(row?.total)
      const view = await w.client.projects.budget.get({ projectId: w.vg.id })
      expect(view.totals.budget).toBe(page.summary.total)
      await checkBudgetsNow(tx)
    }))

  it('refuses an item whose phase would overflow what a budget can hold, leaving no item', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      await expect(
        w.client.projects.boq.addItem(
          itemInput(w.vg, { quantity: '99999999999', rate: '99999999999.99' }),
        ),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      const rows = await tx.select().from(boqItems).where(eq(boqItems.projectId, w.vg.id))
      expect(rows).toEqual([])
    }))
})

describe('writes on an archived project or company', () => {
  it('refuses edit, remove and keep-as-original once the project is archived', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const { item } = await ran(w.client.projects.boq.addItem(itemInput(w.vg)))
      await w.as(w.org.owner).projects.archive({ id: w.vg.id })
      await expect(
        w.client.projects.boq.updateItem({ id: item.id, expectedVersion: 1, quantity: '2' }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'project_archived' } })
      await expect(
        w.client.projects.boq.removeItem({ id: item.id, expectedVersion: 1 }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'project_archived' } })
      await expect(
        w
          .as(w.org.owner)
          .projects.budget.baseline({ projectId: w.vg.id, expectedTotal: '158240000.00' }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'project_archived' } })
      const [row] = await tx.select().from(boqItems).where(eq(boqItems.id, item.id))
      expect(row).toMatchObject({ quantity: '18400.000', version: 1 })
    }))

  it('refuses edit, remove and keep-as-original once the company is archived', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const { item } = await ran(w.client.projects.boq.addItem(itemInput(w.pv)))
      await archiveEntityRow(tx, w.parkview, w.org.owner)
      await expect(
        w.client.projects.boq.updateItem({ id: item.id, expectedVersion: 1, quantity: '2' }),
      ).rejects.toMatchObject({ data: { reason: 'entity_archived' } })
      await expect(
        w.client.projects.boq.removeItem({ id: item.id, expectedVersion: 1 }),
      ).rejects.toMatchObject({ data: { reason: 'entity_archived' } })
      await expect(
        w
          .as(w.org.owner)
          .projects.budget.baseline({ projectId: w.pv.id, expectedTotal: '158240000.00' }),
      ).rejects.toMatchObject({ data: { reason: 'entity_archived' } })
    }))

  it('still lets the BoQ and budget be read on an archived project', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      await ran(w.client.projects.boq.addItem(itemInput(w.vg)))
      await w.as(w.org.owner).projects.archive({ id: w.vg.id })
      expect((await w.client.projects.boq.list({ projectId: w.vg.id })).summary.itemCount).toBe(1)
      expect((await w.client.projects.budget.get({ projectId: w.vg.id })).totals.budget).toBe(
        '158240000.00',
      )
    }))
})

describe('the original budget', () => {
  it('stays as first kept when items are edited or removed afterwards', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const { item } = await ran(w.client.projects.boq.addItem(itemInput(w.vg)))
      await w.as(w.org.owner).projects.budget.baseline({
        projectId: w.vg.id,
        expectedTotal: '158240000.00',
      })
      await w.client.projects.boq.updateItem({ id: item.id, expectedVersion: 1, rate: '9000' })
      const view = await w.client.projects.budget.get({ projectId: w.vg.id })
      expect(view.totals).toMatchObject({
        budget: '165600000.00',
        originalBudget: '158240000.00',
      })
      await w.client.projects.boq.removeItem({ id: item.id, expectedVersion: 2 })
      const after = await w.client.projects.budget.get({ projectId: w.vg.id })
      expect(after.totals).toMatchObject({ budget: '0.00', originalBudget: '158240000.00' })
      await expect(
        w.as(w.org.owner).projects.budget.baseline({ projectId: w.vg.id, expectedTotal: '0.00' }),
      ).rejects.toMatchObject({ data: { reason: 'already_baselined' } })
    }))

  it('is not kept at Start construction when every item is a rate-only line at ₦0', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const p = await createProject(tx, w.org, { entityId: w.victoria.id, name: 'Abuja Heights' })
      await createBoqItem(tx, w.org, p, { quantity: '5', rate: '0' })
      const moved = await w.client.projects.setStatus({
        id: p.id,
        expectedVersion: 1,
        status: 'in_construction',
      })
      expect(moved.costs).toMatchObject({ budget: '0.00', originalTotal: null, baselinedAt: null })
    }))

  it('lets a handed-over project keep its original at the total the page showed', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const p = await createProject(tx, w.org, {
        entityId: w.victoria.id,
        name: 'Victoria Gardens Phase 1',
        status: 'handed_over',
      })
      await createBoqItem(tx, w.org, p, { quantity: '3', rate: '1000.50' })
      const kept = await w.as(w.org.owner).projects.budget.baseline({
        projectId: p.id,
        expectedTotal: '3001.50',
      })
      expect(kept.totals.originalBudget).toBe('3001.50')
    }))

  it('keeps the original in the database as ₦0 for phases that had no items', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      await createBoqItem(tx, w.org, w.vg, { quantity: '1', rate: '100' })
      await w
        .as(w.org.owner)
        .projects.budget.baseline({ projectId: w.vg.id, expectedTotal: '100.00' })
      const rows = await tx
        .select({ phase: projectPhases.phase, original: projectPhases.originalBudget })
        .from(projectPhases)
        .where(eq(projectPhases.projectId, w.vg.id))
      expect(rows.every((r) => r.original !== null)).toBe(true)
      expect(sumMoney(rows.map((r) => r.original ?? '0'))).toBe('100.00')
    }))
})

describe('budget-weighted progress', () => {
  it('weighs by the default shares while the BoQ holds only ₦0 rate-only lines', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      await createBoqItem(tx, w.org, w.vg, { phase: 'roofing', quantity: '10', rate: '0' })
      const d = await w.client.projects.get({ id: w.vg.id })
      expect(d.costs).toMatchObject({ weightedBy: 'default', budget: '0.00' })
    }))

  it('weighs by budget once any phase has an amount, listing the phases that weigh nothing', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      await createBoqItem(tx, w.org, w.vg, { phase: 'roofing', quantity: '1', rate: '0.01' })
      const d = await w.client.projects.get({ id: w.vg.id })
      expect(d.costs?.weightedBy).toBe('budget')
      expect(d.costs?.unweightedPhases).not.toContain('roofing')
      expect(d.costs?.unweightedPhases).toContain('handover')
    }))

  it('returns to the default weights when the last priced item is removed', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const { item } = await ran(w.client.projects.boq.addItem(itemInput(w.vg)))
      expect((await w.client.projects.get({ id: w.vg.id })).costs?.weightedBy).toBe('budget')
      await w.client.projects.boq.removeItem({ id: item.id, expectedVersion: 1 })
      expect((await w.client.projects.get({ id: w.vg.id })).costs?.weightedBy).toBe('default')
    }))
})

describe('budgets in the project list', () => {
  it('shows a budget only where there is a BoQ, and only the projects in a person’s limit', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      await createBoqItem(tx, w.org, w.vg, { quantity: '1', rate: '250' })
      const owner = await w.as(w.org.owner).projects.list({})
      const budgets = Object.fromEntries(owner.items.map((p) => [p.name, p.budget]))
      expect(budgets).toMatchObject({
        'Victoria Gardens Phase 2': '250.00',
        'Parkview Residences': '0.00',
      })
      const halima = await w.as(w.halima.user).projects.list({})
      expect(halima.items.map((p) => p.name)).toEqual(['Victoria Gardens Phase 2'])
      const viewer = await w.as(w.viewer.user).projects.list({})
      expect(viewer.items.find((p) => p.name === 'Victoria Gardens Phase 2')?.budget).toBe('250.00')
    }))
})

describe('the deferred budget check at a real commit', () => {
  async function freshProject() {
    const org = await createOrganization(db, {
      name: `Budget guard ${uniqueSuffix()}`.slice(0, 80),
    })
    const entity = await createEntity(db, org, { name: 'Victoria Gardens Dev. Ltd' })
    const project = await createProject(db, org, {
      entityId: entity.id,
      status: 'in_construction',
    })
    return { org, project }
  }

  it('refuses to commit an item written without refreshing its phase budget', async () => {
    const { org, project } = await freshProject()
    const error = await db
      .transaction(async (tx) => {
        await tx.insert(boqItems).values({
          organizationId: org.id,
          projectId: project.id,
          phaseId: project.phaseOf('roofing').id,
          description: 'Roofing sheet',
          unit: 'm²',
          quantity: '10',
          rate: '1000',
          amount: '10000.00',
          sortOrder: 1,
          createdByUserId: org.owner.id,
        })
      })
      .catch((e: unknown) => e)
    expect(isGuardViolation(error, 'phase_budget_matches')).toBe(true)
    const rows = await db.select().from(boqItems).where(eq(boqItems.projectId, project.id))
    expect(rows).toEqual([])
  })

  it('commits when the refresh is written in the same transaction, even with a raw insert', async () => {
    const { org, project } = await freshProject()
    const phaseId = project.phaseOf('roofing').id
    await db.transaction(async (tx) => {
      await tx.insert(boqItems).values({
        organizationId: org.id,
        projectId: project.id,
        phaseId,
        description: 'Roofing sheet',
        unit: 'm²',
        quantity: '10',
        rate: '1000',
        amount: '10000.00',
        sortOrder: 1,
        createdByUserId: org.owner.id,
      })
      await tx
        .update(projectPhases)
        .set({ budget: '10000.00' })
        .where(eq(projectPhases.id, phaseId))
    })
    const [phase] = await db.select().from(projectPhases).where(eq(projectPhases.id, phaseId))
    expect(phase?.budget).toBe('10000.00')
  })

  it('keeps two concurrent service writers and a refused raw writer from corrupting a budget', async () => {
    const { org, project } = await freshProject()
    const member = await createMember(db, org, { role: 'project_manager', name: 'Kunle Ojo' })
    const { clientAs } = await import('@/test/router-client')
    const client = () => clientAs(db, member.user, { activeOrganizationId: org.id }).client
    const add = (n: number) =>
      client().projects.boq.addItem({
        projectId: project.id,
        phaseId: project.phaseOf('roofing').id,
        description: `Sheet ${n}`,
        unit: 'm²',
        quantity: '3',
        rate: '0.01',
      })
    const raw = db.transaction(async (tx) => {
      await tx.insert(boqItems).values({
        organizationId: org.id,
        projectId: project.id,
        phaseId: project.phaseOf('roofing').id,
        description: 'Raw',
        unit: 'm²',
        quantity: '1',
        rate: '1',
        amount: '1.00',
        sortOrder: 99,
        createdByUserId: org.owner.id,
      })
    })
    const results = await Promise.allSettled([add(1), add(2), raw, add(3)])
    expect(results[2]?.status).toBe('rejected')
    const [row] = await db
      .select({
        budget: projectPhases.budget,
        summed: sql<string>`(select coalesce(sum(b.amount), 0)::numeric(14, 2)::text
          from boq_items b where b.phase_id = ${qualified(projectPhases.id)})`,
      })
      .from(projectPhases)
      .where(eq(projectPhases.id, project.phaseOf('roofing').id))
    expect(row?.budget).toBe(row?.summed)
  })
})
