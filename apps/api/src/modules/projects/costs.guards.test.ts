import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { boqItems, materialRates, materials, projectPhases, projects } from '@/db/schema'
import { type GuardName, isGuardViolation } from '@/lib/errors'
import { truncateGuardedTables, withRollback } from '@/test/db'
import {
  archiveEntityRow,
  createBoqItem,
  createEntity,
  createMaterial,
  createOrganization,
  createProject,
  createRate,
} from '@/test/factories'
import { checkBudgetsNow } from './costs.test-world'

// The 0034/0035 checks and triggers: the BoQ, rates and budgets hold even against a write that
// skips the services.

const attempt = (tx: DbOrTx, run: (inner: DbOrTx) => Promise<unknown>) =>
  tx.transaction(async (inner) => void (await run(inner))).catch((e: unknown) => e)

async function refused(tx: DbOrTx, guard: GuardName, run: (inner: DbOrTx) => Promise<unknown>) {
  expect(isGuardViolation(await attempt(tx, run), guard), guard).toBe(true)
}

/** A CHECK constraint (23514 naming it) refused the write. */
async function checked(tx: DbOrTx, name: string, run: (inner: DbOrTx) => Promise<unknown>) {
  let e = (await attempt(tx, run)) as { cause?: unknown; code?: string; constraint?: string }
  // Drizzle wraps the driver's error; the pg error is on `cause`.
  while (e && typeof e.code !== 'string' && e.cause) e = e.cause as typeof e
  expect({ name, constraint: e?.constraint, code: e?.code }).toEqual({
    name,
    constraint: name,
    code: '23514',
  })
}

async function setup(tx: DbOrTx) {
  const org = await createOrganization(tx)
  const entity = await createEntity(tx, org)
  const project = await createProject(tx, org, { entityId: entity.id, status: 'in_construction' })
  const cement = await createMaterial(tx, org)
  const rate = await createRate(tx, org, cement)
  const item = await createBoqItem(tx, org, project, { materialId: cement.id })
  const rawItem = (overrides: Partial<typeof boqItems.$inferInsert> = {}) => ({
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
    ...overrides,
  })
  return { org, entity, project, cement, rate, item, rawItem }
}

describe('costs guards', () => {
  it('checks at commit that a phase budget equals the sum of its items', () =>
    withRollback(async (tx) => {
      const s = await setup(tx)
      // A raw insert that skips the refresh: the deferred check refuses it.
      await refused(tx, 'phase_budget_matches', async (i) => {
        await i.insert(boqItems).values(s.rawItem())
        await checkBudgetsNow(i)
      })
      await refused(tx, 'phase_budget_matches', async (i) => {
        await i
          .update(projectPhases)
          .set({ budget: '1.00' })
          .where(eq(projectPhases.id, s.project.phaseOf('handover').id))
        await checkBudgetsNow(i)
      })
      await refused(tx, 'phase_budget_matches', async (i) => {
        await i.delete(boqItems).where(eq(boqItems.id, s.item.id))
        await checkBudgetsNow(i)
      })
      // The services' own order (write, then refresh) passes.
      await checkBudgetsNow(tx)
    }))

  it('checks a phase again after it was verified and then written in the same transaction', () =>
    withRollback(async (tx) => {
      const s = await setup(tx)
      await refused(tx, 'phase_budget_matches', async (i) => {
        // Verified once (marked), then a raw insert that skips the refresh: checked again.
        await checkBudgetsNow(i)
        await i
          .insert(boqItems)
          .values(s.rawItem({ phaseId: s.project.phaseOf('superstructure').id }))
        await checkBudgetsNow(i)
      })
    }))

  it('checks amount = round(quantity × rate, 2), a quantity above 0 and NGN', () =>
    withRollback(async (tx) => {
      const s = await setup(tx)
      await checked(tx, 'boq_items_amount', (i) =>
        i.insert(boqItems).values(s.rawItem({ amount: '10000.01' })),
      )
      await checked(tx, 'boq_items_quantity_positive', (i) =>
        i.insert(boqItems).values(s.rawItem({ quantity: '0', amount: '0' })),
      )
      await checked(tx, 'boq_items_currency_ngn', (i) =>
        i.insert(boqItems).values(s.rawItem({ currency: 'USD' })),
      )
      await checked(tx, 'material_rates_rate_positive', (i) =>
        i.insert(materialRates).values({
          organizationId: s.org.id,
          materialId: s.cement.id,
          rate: '0',
          rateOn: '2026-01-01',
          source: 'manual',
          enteredByUserId: s.org.owner.id,
        }),
      )
      await checked(tx, 'material_rates_quote_supplier', (i) =>
        i.insert(materialRates).values({
          organizationId: s.org.id,
          materialId: s.cement.id,
          rate: '1',
          rateOn: '2026-01-01',
          source: 'quote',
          enteredByUserId: s.org.owner.id,
        }),
      )
      await checked(tx, 'material_rates_rate_on_past', (i) =>
        i.insert(materialRates).values({
          organizationId: s.org.id,
          materialId: s.cement.id,
          rate: '1',
          rateOn: sql`((now() at time zone 'Africa/Lagos')::date + 1)`,
          source: 'manual',
          enteredByUserId: s.org.owner.id,
        }),
      )
    }))

  it('keeps the original budget once, and a phase with one', () =>
    withRollback(async (tx) => {
      const s = await setup(tx)
      const phase = eq(projectPhases.id, s.project.phaseOf('superstructure').id)
      await tx.update(projectPhases).set({ originalBudget: '860000.00' }).where(phase)
      await refused(tx, 'phase_original_budget_fixed', (i) =>
        i.update(projectPhases).set({ originalBudget: '1.00' }).where(phase),
      )
      await refused(tx, 'phase_original_budget_fixed', (i) =>
        i.update(projectPhases).set({ originalBudget: null }).where(phase),
      )
      const roofing = eq(projectPhases.id, s.project.phaseOf('roofing').id)
      await tx.update(projectPhases).set({ originalBudget: '5.00' }).where(roofing)
      await refused(tx, 'project_phases_remove_unstarted', (i) =>
        i.delete(projectPhases).where(roofing),
      )
    }))

  it('keeps rates append-only: only the withdrawal columns move, nothing is deleted', () =>
    withRollback(async (tx) => {
      const s = await setup(tx)
      const r = eq(materialRates.id, s.rate.id)
      await refused(tx, 'material_rates_append_only', (i) =>
        i.update(materialRates).set({ rate: '1.00' }).where(r),
      )
      await refused(tx, 'material_rates_append_only', (i) =>
        i.update(materialRates).set({ supplierName: 'Someone else' }).where(r),
      )
      await refused(tx, 'material_rates_append_only', (i) => i.delete(materialRates).where(r))
      await tx
        .update(materialRates)
        .set({
          withdrawnAt: new Date(),
          withdrawnByUserId: s.org.owner.id,
          withdrawnReason: 'Wrong',
        })
        .where(r)
    }))

  it('never changes an id, rewrites a withdrawal, or rewrites the project’s baseline', () =>
    withRollback(async (tx) => {
      const s = await setup(tx)
      const newId = '0192f6a0-0000-7000-8000-00000000abcd'
      await refused(tx, 'material_rates_append_only', (i) =>
        i.update(materialRates).set({ id: newId }).where(eq(materialRates.id, s.rate.id)),
      )
      await refused(tx, 'materials_never_deleted', (i) =>
        i.update(materials).set({ id: newId }).where(eq(materials.id, s.cement.id)),
      )
      await refused(tx, 'boq_items_fixed', (i) =>
        i.update(boqItems).set({ id: newId }).where(eq(boqItems.id, s.item.id)),
      )
      const r = eq(materialRates.id, s.rate.id)
      await tx
        .update(materialRates)
        .set({
          withdrawnAt: new Date(),
          withdrawnByUserId: s.org.owner.id,
          withdrawnReason: 'Wrong',
        })
        .where(r)
      await refused(tx, 'material_rates_append_only', (i) =>
        i.update(materialRates).set({ withdrawnReason: 'A better reason' }).where(r),
      )
      // Restore (set → null) is allowed.
      await tx
        .update(materialRates)
        .set({ withdrawnAt: null, withdrawnByUserId: null, withdrawnReason: null })
        .where(r)
      const p = eq(projects.id, s.project.id)
      await tx
        .update(projects)
        .set({ budgetBaselinedAt: new Date(), budgetBaselinedByUserId: s.org.owner.id })
        .where(p)
      await refused(tx, 'projects_budget_baseline_fixed', (i) =>
        i
          .update(projects)
          .set({ budgetBaselinedAt: new Date(0) })
          .where(p),
      )
      await refused(tx, 'projects_budget_baseline_fixed', (i) =>
        i.update(projects).set({ budgetBaselinedAt: null, budgetBaselinedByUserId: null }).where(p),
      )
    }))

  it('pins search_path on every function 0035 adds or replaces', () =>
    withRollback(async (tx) => {
      const names = [
        'phase_budget_marker',
        'phase_budget_check',
        'phase_budget_matches',
        'phase_budget_unverified',
        'phase_original_budget_fixed',
        'project_phases_remove_unstarted',
        'projects_budget_baseline_fixed',
        'material_rates_append_only',
        'materials_never_deleted',
        'materials_unit_fixed',
        'boq_items_same_unit',
        'boq_items_fixed',
      ]
      const rows = await tx.execute<{ name: string; config: string[] | null }>(sql`
        select proname as name, proconfig as config from pg_proc
        where proname in (${sql.join(
          names.map((n) => sql`${n}`),
          sql`, `,
        )})`)
      expect(rows.rows.map((r) => r.name).sort()).toEqual([...names].sort())
      for (const r of rows.rows) {
        expect({ name: r.name, config: r.config }).toEqual({
          name: r.name,
          config: ['search_path=pg_catalog, public, pg_temp'],
        })
      }
    }))

  it('never deletes a material and fixes its unit once used', () =>
    withRollback(async (tx) => {
      const s = await setup(tx)
      const m = eq(materials.id, s.cement.id)
      await refused(tx, 'materials_never_deleted', (i) => i.delete(materials).where(m))
      await refused(tx, 'materials_unit_fixed', (i) =>
        i.update(materials).set({ unit: 'tonne' }).where(m),
      )
      await tx.update(materials).set({ unit: 'Bag' }).where(m)
      const unused = await createMaterial(tx, s.org, { name: 'Diesel', unit: 'litre' })
      await tx.update(materials).set({ unit: 'drum' }).where(eq(materials.id, unused.id))
    }))

  it('links an item only to a material in its unit, and keeps it with its project', () =>
    withRollback(async (tx) => {
      const s = await setup(tx)
      await refused(tx, 'boq_items_same_unit', (i) =>
        i.update(boqItems).set({ unit: 'tonne' }).where(eq(boqItems.id, s.item.id)),
      )
      const other = await createProject(tx, s.org, { entityId: s.entity.id, name: 'Other estate' })
      await refused(tx, 'boq_items_fixed', (i) =>
        i
          .update(boqItems)
          .set({ projectId: other.id, phaseId: other.phaseOf('superstructure').id })
          .where(eq(boqItems.id, s.item.id)),
      )
    }))

  it('freezes the BoQ under an archived project or company', () =>
    withRollback(async (tx) => {
      const s = await setup(tx)
      await tx
        .update(projects)
        .set({ archivedAt: new Date(), archivedByUserId: s.org.owner.id })
        .where(eq(projects.id, s.project.id))
      await refused(tx, 'project_children_writable', (i) =>
        i.update(boqItems).set({ description: 'Changed' }).where(eq(boqItems.id, s.item.id)),
      )
      await tx
        .update(projects)
        .set({ archivedAt: null, archivedByUserId: null })
        .where(eq(projects.id, s.project.id))
      await archiveEntityRow(tx, s.entity, s.org.owner)
      await refused(tx, 'project_children_writable', (i) => i.insert(boqItems).values(s.rawItem()))
    }))

  it('refuses TRUNCATE on the three new tables', () =>
    withRollback(async (tx) => {
      const guarded = await truncateGuardedTables(tx)
      expect(guarded).toEqual(expect.arrayContaining(['materials', 'material_rates', 'boq_items']))
    }))
})
