import { Decimal, MONEY_LIMIT, projectPercent, sumMoney, toMoneyString } from '@vento/shared'
import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { boqItems, projectPhases, projects } from '@/db/schema'
import { badRequest } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { type ProjectRecord, projectTarget } from './project-access'
import { projectBudgetSql } from './project-progress-sql'

// Budgets are stored sums of the BoQ (decision 0034). Every BoQ write calls refreshBudgets for the
// phases it touched and then refreshProgress, in its own transaction and under the project's
// lock, before it commits; the deferred phase_budget_matches trigger checks the result.

type OrgCtx = Pick<ServiceContext, 'organizationId'>

const TOO_LARGE =
  'This would take the BoQ total over ₦999,999,999,999.99. Check the quantities and rates.'

/**
 * Each touched phase's budget again from its items. Refuses (BAD_REQUEST `amount_too_large`) a
 * write that would take a phase or the project past what numeric(14,2) holds, before Postgres
 * would.
 */
export async function refreshBudgets(
  tx: DbOrTx,
  ctx: OrgCtx,
  projectId: string,
  phaseIds: readonly string[],
): Promise<void> {
  const sums = await tx
    .select({ phaseId: boqItems.phaseId, total: sql<string>`sum(${boqItems.amount})::text` })
    .from(boqItems)
    .where(and(eq(boqItems.organizationId, ctx.organizationId), eq(boqItems.projectId, projectId)))
    .groupBy(boqItems.phaseId)
  const byPhase = new Map(sums.map((s) => [s.phaseId, s.total]))
  const projectTotal = sums.reduce((a, s) => a.plus(s.total), new Decimal(0))
  if (projectTotal.gt(MONEY_LIMIT)) throw badRequest('amount_too_large', TOO_LARGE)
  for (const phaseId of new Set(phaseIds)) {
    await tx
      .update(projectPhases)
      .set({ budget: toMoneyString(byPhase.get(phaseId) ?? 0) })
      .where(
        and(
          eq(projectPhases.organizationId, ctx.organizationId),
          eq(projectPhases.projectId, projectId),
          eq(projectPhases.id, phaseId),
        ),
      )
  }
}

/**
 * The stored project % from the phases and their budgets, without bumping plan_version: a BoQ
 * edit moves the weights but isn't a plan change, so an open *Update progress* sheet stays fresh.
 */
export async function refreshProgress(tx: DbOrTx, ctx: OrgCtx, projectId: string): Promise<string> {
  const phases = await tx
    .select({
      phase: projectPhases.phase,
      percentComplete: projectPhases.percentComplete,
      budget: projectPhases.budget,
    })
    .from(projectPhases)
    .where(
      and(
        eq(projectPhases.organizationId, ctx.organizationId),
        eq(projectPhases.projectId, projectId),
      ),
    )
  const progressPercent = projectPercent(phases)
  await tx
    .update(projects)
    .set({ progressPercent })
    .where(and(eq(projects.organizationId, ctx.organizationId), eq(projects.id, projectId)))
  return progressPercent
}

/** The project's BoQ total and whether its original budget is kept. */
export async function budgetState(
  db: DbOrTx,
  ctx: OrgCtx,
  projectId: string,
): Promise<{ total: string; baselinedAt: Date | null }> {
  const [row] = await db
    .select({
      baselinedAt: projects.budgetBaselinedAt,
      total: sql<string>`${projectBudgetSql}::text`,
    })
    .from(projects)
    .where(and(eq(projects.organizationId, ctx.organizationId), eq(projects.id, projectId)))
  return { total: toMoneyString(row?.total ?? 0), baselinedAt: row?.baselinedAt ?? null }
}

export type BaselineTrigger = 'construction_started' | 'kept_by_person'

/**
 * Keeps every phase's budget as its original, once (decision 0034). The caller holds the
 * project's lock and has checked it isn't kept yet and the total is above 0.
 */
export async function baselineBudget(
  tx: DbOrTx,
  ctx: ServiceContext,
  project: Pick<ProjectRecord, 'id' | 'name' | 'entityId'>,
  trigger: BaselineTrigger,
): Promise<string> {
  const kept = await tx
    .update(projectPhases)
    .set({ originalBudget: sql`${projectPhases.budget}` })
    .where(
      and(
        eq(projectPhases.organizationId, ctx.organizationId),
        eq(projectPhases.projectId, project.id),
        isNull(projectPhases.originalBudget),
      ),
    )
    .returning({ budget: projectPhases.budget })
  await tx
    .update(projects)
    .set({ budgetBaselinedAt: new Date(), budgetBaselinedByUserId: ctx.user.id })
    .where(
      and(
        eq(projects.organizationId, ctx.organizationId),
        eq(projects.id, project.id),
        isNull(projects.budgetBaselinedAt),
      ),
    )
  const originalTotal = sumMoney(kept.map((k) => k.budget))
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'projects.budget.baselined',
    actor: actorOf(ctx),
    target: projectTarget(project),
    metadata: { entityId: project.entityId, trigger, originalTotal },
  })
  return originalTotal
}

/** After a status change: entering construction with a BoQ keeps the original budget (question 7). */
export async function baselineOnConstruction(
  tx: DbOrTx,
  ctx: ServiceContext,
  project: Pick<ProjectRecord, 'id' | 'name' | 'entityId'>,
): Promise<void> {
  const state = await budgetState(tx, ctx, project.id)
  if (state.baselinedAt || new Decimal(state.total).lte(0)) return
  await baselineBudget(tx, ctx, project, 'construction_started')
}

/** The phases of these projects (the costs seam answers by phase). */
export async function phaseIdsOf(
  db: DbOrTx,
  ctx: OrgCtx,
  projectIds: readonly string[],
): Promise<{ id: string; projectId: string }[]> {
  if (projectIds.length === 0) return []
  return db
    .select({ id: projectPhases.id, projectId: projectPhases.projectId })
    .from(projectPhases)
    .where(
      and(
        eq(projectPhases.organizationId, ctx.organizationId),
        inArray(projectPhases.projectId, [...projectIds]),
      ),
    )
}
