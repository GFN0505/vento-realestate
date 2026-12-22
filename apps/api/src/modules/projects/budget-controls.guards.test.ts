import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { boqItems, budgetBaselines, importJobs, projectPhases, projects } from '@/db/schema'
import { type GuardName, isForeignKeyViolation, isGuardViolation } from '@/lib/errors'
import { truncateGuardedTables, withRollback } from '@/test/db'
import {
  contextFor,
  createBoqItem,
  createEntity,
  createImportJob,
  createOrganization,
  createProject,
  keepOriginalBudgetOf,
} from '@/test/factories'
import { supersedeBaseline } from './budget-writes'

// The 0039 guards (decision 0038): original budgets change only by an owner's superseding
// version, versions are history, the project's pointer only moves forward, and a waiting import
// moves only to imported or back to staged. Each holds against a write that skips the services.

const attempt = (tx: DbOrTx, run: (inner: DbOrTx) => Promise<unknown>) =>
  tx.transaction(async (inner) => void (await run(inner))).catch((e: unknown) => e)

async function refused(tx: DbOrTx, guard: GuardName, run: (inner: DbOrTx) => Promise<unknown>) {
  expect(isGuardViolation(await attempt(tx, run), guard), guard).toBe(true)
}

async function setup(tx: DbOrTx) {
  const org = await createOrganization(tx)
  const entity = await createEntity(tx, org)
  const project = await createProject(tx, org, { entityId: entity.id, status: 'in_construction' })
  await createBoqItem(tx, org, project, { quantity: '100', rate: '8600' })
  await keepOriginalBudgetOf(tx, org, project)
  const superstructure = project.phaseOf('superstructure').id
  const setOriginal = (db: DbOrTx, value: string) =>
    db
      .update(projectPhases)
      .set({ originalBudget: value })
      .where(eq(projectPhases.id, superstructure))
  return { org, project, superstructure, setOriginal }
}

const versionsOf = (tx: DbOrTx, projectId: string) =>
  tx
    .select()
    .from(budgetBaselines)
    .where(eq(budgetBaselines.projectId, projectId))
    .orderBy(budgetBaselines.version)

describe('budget controls guards', () => {
  it('refuses a raw change to an original budget without a superseding version', () =>
    withRollback(async (tx) => {
      const s = await setup(tx)
      await refused(tx, 'phase_original_budget_fixed', (i) => s.setOriginal(i, '1.00'))
    }))

  it('lets the superseding transaction rewrite originals only to what its version records', () =>
    withRollback(async (tx) => {
      const s = await setup(tx)
      await createBoqItem(tx, s.org, s.project, { quantity: '1', rate: '100', sortOrder: 2 })
      const ctx = await contextFor(tx, s.org.owner, s.org)
      await supersedeBaseline(tx, ctx, s.project, 'The bank signed the revised BoQ')
      const [phase] = await tx
        .select({ original: projectPhases.originalBudget })
        .from(projectPhases)
        .where(eq(projectPhases.id, s.superstructure))
      expect(phase?.original).toBe('860100.00')
      await refused(tx, 'phase_original_budget_fixed', (i) => s.setOriginal(i, '999.00'))
    }))

  it('keeps every version as it was: no update or delete, and no TRUNCATE', () =>
    withRollback(async (tx) => {
      const s = await setup(tx)
      const [v1] = await versionsOf(tx, s.project.id)
      const whereV1 = eq(budgetBaselines.id, v1?.id ?? '')
      await refused(tx, 'budget_baselines_append_only', (i) =>
        i.update(budgetBaselines).set({ total: '1.00' }).where(whereV1),
      )
      await refused(tx, 'budget_baselines_append_only', (i) =>
        i.delete(budgetBaselines).where(whereV1),
      )
      expect(await truncateGuardedTables(tx)).toContain('budget_baselines')
    }))

  it('moves the project’s current version only forward, and only to its own', () =>
    withRollback(async (tx) => {
      const s = await setup(tx)
      const ctx = await contextFor(tx, s.org.owner, s.org)
      await supersedeBaseline(tx, ctx, s.project, 'The bank signed the revised BoQ')
      const [v1] = await versionsOf(tx, s.project.id)
      const point = (i: DbOrTx, id: string | null) =>
        i.update(projects).set({ budgetBaselineId: id }).where(eq(projects.id, s.project.id))
      await refused(tx, 'projects_budget_baseline_forward', (i) => point(i, v1?.id ?? ''))
      await refused(tx, 'projects_budget_baseline_forward', (i) => point(i, null))
      // Another project's later version passes the forward check; the key refuses it.
      const other = await createProject(tx, s.org, {
        entityId: s.project.entityId,
        name: 'Parkview Residences',
        status: 'in_construction',
      })
      await createBoqItem(tx, s.org, other)
      await keepOriginalBudgetOf(tx, s.org, other)
      for (const reason of ['The bank signed revision 2', 'The bank signed revision 3']) {
        await supersedeBaseline(tx, ctx, other, reason)
      }
      const theirs = (await versionsOf(tx, other.id)).at(-1)
      const e = await attempt(tx, (i) => point(i, theirs?.id ?? ''))
      expect(isForeignKeyViolation(e, 'projects_budget_baseline_fk')).toBe(true)
    }))

  it('never makes an import wait without a request, nor brings a discarded one back', () =>
    withRollback(async (tx) => {
      const s = await setup(tx)
      const job = await createImportJob(tx, s.org, s.project)
      const where = eq(importJobs.id, job.id)
      const e = (await attempt(tx, (i) =>
        i.update(importJobs).set({ status: 'waiting' }).where(where),
      )) as { cause?: { constraint?: string } }
      expect(e.cause?.constraint).toBe('import_jobs_waiting_request')
      await tx.update(importJobs).set({ status: 'discarded', discardedAt: new Date() }).where(where)
      await refused(tx, 'import_jobs_flow', (i) =>
        i.execute(sql`update import_jobs set status = 'staged', discarded_at = null
          where id = ${job.id}`),
      )
    }))

  it('still never lets items join an import already imported', () =>
    withRollback(async (tx) => {
      const s = await setup(tx)
      const job = await createImportJob(tx, s.org, s.project, { status: 'imported' })
      await refused(tx, 'boq_items_import_staged', (i) =>
        i.insert(boqItems).values({
          organizationId: s.org.id,
          projectId: s.project.id,
          phaseId: s.superstructure,
          importJobId: job.id,
          description: 'Late item',
          unit: 'nr',
          quantity: '1',
          rate: '0',
          amount: '0.00',
          sortOrder: 9,
          createdByUserId: s.org.owner.id,
        }),
      )
    }))
})
