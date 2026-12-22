import {
  type BaselinePhases,
  type BaselineTrigger,
  Decimal,
  inPhaseOrder,
  MONEY_LIMIT,
  projectPercent,
  sumMoney,
  toMoneyString,
} from '@vento/shared'
import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { boqItems, budgetBaselines, projectPhases, projects } from '@/db/schema'
import type { EmailMessage } from '@/email/mailer'
import { badRequest } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { supersededAlerts } from './budget-emails'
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

/** The phases' budgets as a version keeps them, in catalog order. */
function keptPhases(
  rows: readonly { id: string; phase: BaselinePhases[number]['phase']; budget: string }[],
): BaselinePhases {
  return inPhaseOrder(rows).map((r) => ({ phaseId: r.id, phase: r.phase, budget: r.budget }))
}

/**
 * Keeps every phase's budget as its original, once (decision 0034), and writes it as version 1
 * of the original budget (decision 0038). The caller holds the project's lock and has checked it
 * isn't kept yet and the total is above 0.
 */
export async function baselineBudget(
  tx: DbOrTx,
  ctx: ServiceContext,
  project: Pick<ProjectRecord, 'id' | 'name' | 'entityId'>,
  trigger: Exclude<BaselineTrigger, 'superseded'>,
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
    .returning({ id: projectPhases.id, phase: projectPhases.phase, budget: projectPhases.budget })
  const originalTotal = sumMoney(kept.map((k) => k.budget))
  const [version] = await tx
    .insert(budgetBaselines)
    .values({
      organizationId: ctx.organizationId,
      projectId: project.id,
      version: 1,
      trigger,
      total: originalTotal,
      phases: keptPhases(kept),
      keptByUserId: ctx.user.id,
    })
    .returning({ id: budgetBaselines.id })
  if (!version) throw new Error('Budget baseline insert returned nothing')
  await tx
    .update(projects)
    .set({
      budgetBaselinedAt: new Date(),
      budgetBaselinedByUserId: ctx.user.id,
      budgetBaselineId: version.id,
    })
    .where(
      and(
        eq(projects.organizationId, ctx.organizationId),
        eq(projects.id, project.id),
        isNull(projects.budgetBaselinedAt),
      ),
    )
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'projects.budget.baselined',
    actor: actorOf(ctx),
    target: projectTarget(project),
    metadata: { entityId: project.entityId, trigger, originalTotal, version: 1 },
  })
  return originalTotal
}

/**
 * Supersede original budget (decision 0038): the BoQ as it is now becomes the next version, with
 * the owner's reason; every phase's original is rewritten to its budget in this same transaction
 * (the 0039 guard allows it only here), and the project points at the new version. The old one
 * stays in the history. The caller holds the project's lock and has checked it's kept already.
 */
export async function supersedeBaseline(
  tx: DbOrTx,
  ctx: ServiceContext,
  project: Pick<ProjectRecord, 'id' | 'name' | 'entityId'>,
  reason: string,
): Promise<{ version: number; fromTotal: string; toTotal: string; emails: EmailMessage[] }> {
  const phases = await tx
    .select({
      id: projectPhases.id,
      phase: projectPhases.phase,
      budget: projectPhases.budget,
      originalBudget: projectPhases.originalBudget,
    })
    .from(projectPhases)
    .where(
      and(
        eq(projectPhases.organizationId, ctx.organizationId),
        eq(projectPhases.projectId, project.id),
      ),
    )
  const fromTotal = sumMoney(phases.map((p) => p.originalBudget ?? '0.00'))
  const toTotal = sumMoney(phases.map((p) => p.budget))
  const [last] = await tx
    .select({ version: sql<number>`coalesce(max(${budgetBaselines.version}), 0)::int` })
    .from(budgetBaselines)
    .where(
      and(
        eq(budgetBaselines.organizationId, ctx.organizationId),
        eq(budgetBaselines.projectId, project.id),
      ),
    )
  const version = (last?.version ?? 0) + 1
  const [row] = await tx
    .insert(budgetBaselines)
    .values({
      organizationId: ctx.organizationId,
      projectId: project.id,
      version,
      trigger: 'superseded',
      total: toTotal,
      phases: keptPhases(phases),
      reason,
      keptByUserId: ctx.user.id,
    })
    .returning({ id: budgetBaselines.id })
  if (!row) throw new Error('Budget baseline insert returned nothing')
  await tx
    .update(projectPhases)
    .set({ originalBudget: sql`${projectPhases.budget}` })
    .where(
      and(
        eq(projectPhases.organizationId, ctx.organizationId),
        eq(projectPhases.projectId, project.id),
      ),
    )
  await tx
    .update(projects)
    .set({ budgetBaselineId: row.id })
    .where(and(eq(projects.organizationId, ctx.organizationId), eq(projects.id, project.id)))
  // Nobody approves it (question 4), so every other owner hears of it (security L8).
  const emails = await supersededAlerts(tx, ctx, project, { version, fromTotal, toTotal, reason })
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'projects.budget.superseded',
    actor: actorOf(ctx),
    target: projectTarget(project),
    before: { originalTotal: fromTotal },
    after: { originalTotal: toTotal },
    metadata: {
      entityId: project.entityId,
      version,
      fromTotal,
      toTotal,
      reason,
      ownersAlerted: emails.length,
    },
  })
  return { version, fromTotal, toTotal, emails }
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
