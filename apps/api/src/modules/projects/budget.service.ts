import {
  BASELINE_STATUSES,
  type BudgetBaseline,
  type BudgetView,
  Decimal,
  hasPermission,
  inPhaseOrder,
  overBy,
  type ProjectStatus,
  remaining,
  sumMoney,
  type supersedeBudgetInput,
  toMoneyString,
  usedPercent,
} from '@vento/shared'
import { and, desc, eq } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { runQueries } from '@/db/run-queries'
import { budgetBaselines, projectPhases, projects, users } from '@/db/schema'
import type { EmailMessage } from '@/email/mailer'
import { conflict } from '@/lib/errors'
import { baselineBudget, budgetState, supersedeBaseline } from './budget-writes'
import { costsSource, NO_COST, phaseCosts } from './phase-costs'
import {
  assertWritable,
  lastChangedBy,
  loadProject,
  type ProjectRecord,
  readOnlyReason,
} from './project-access'

// Budget vs actual (plan §2, §5): per phase and in total, budget (the BoQ), original (when kept),
// committed and actual (through phaseCosts, ₦0 without purchasing), spent, remaining and % used.
// Keep as original budget is the person's way to baseline a project that started construction
// before its BoQ (question 7). An owner supersedes a wrong original budget; every version stays
// in the history (decision 0038).

type ReadCtx = Pick<ServiceContext, 'organizationId' | 'member' | 'features'>
type SupersedeInput = z.output<typeof supersedeBudgetInput>

const canKeep = (status: ProjectStatus) =>
  (BASELINE_STATUSES as readonly ProjectStatus[]).includes(status)

function figures(budget: string, original: string | null, committed: string, actual: string) {
  const spent = toMoneyString(new Decimal(committed).plus(actual))
  return {
    budget,
    originalBudget: original,
    committed,
    actual,
    spent,
    remaining: remaining(budget, spent),
    usedPercent: usedPercent(spent, budget),
    overBy: overBy(spent, budget),
  }
}

/** Every version of the project's original budget, newest first, with who kept it. */
async function baselineHistory(
  db: DbOrTx,
  ctx: ReadCtx,
  projectId: string,
): Promise<BudgetBaseline[]> {
  const rows = await db
    .select({
      version: budgetBaselines.version,
      trigger: budgetBaselines.trigger,
      total: budgetBaselines.total,
      reason: budgetBaselines.reason,
      byName: users.name,
      at: budgetBaselines.createdAt,
    })
    .from(budgetBaselines)
    .innerJoin(users, eq(users.id, budgetBaselines.keptByUserId))
    .where(
      and(
        eq(budgetBaselines.organizationId, ctx.organizationId),
        eq(budgetBaselines.projectId, projectId),
      ),
    )
    .orderBy(desc(budgetBaselines.version))
  return rows.map((r) => ({
    version: r.version,
    trigger: r.trigger,
    total: r.total,
    reason: r.reason,
    by: { name: r.byName },
    at: r.at.toISOString(),
  }))
}

/** The *Budget vs actual* tab. */
export async function budgetView(db: DbOrTx, ctx: ReadCtx, p: ProjectRecord): Promise<BudgetView> {
  const org = ctx.organizationId
  const [phases, [baseline], costs, baselines] = await runQueries(db, [
    () =>
      db
        .select({
          phaseId: projectPhases.id,
          phase: projectPhases.phase,
          budget: projectPhases.budget,
          originalBudget: projectPhases.originalBudget,
        })
        .from(projectPhases)
        .where(and(eq(projectPhases.organizationId, org), eq(projectPhases.projectId, p.id))),
    () =>
      db
        .select({ at: projects.budgetBaselinedAt, byName: users.name })
        .from(projects)
        .leftJoin(users, eq(users.id, projects.budgetBaselinedByUserId))
        .where(and(eq(projects.organizationId, org), eq(projects.id, p.id))),
    () => phaseCosts(db, ctx, [p.id]),
    () => baselineHistory(db, ctx, p.id),
  ])
  const baselined = Boolean(baseline?.at)
  // "Kept by …" names the current version (a superseding owner, once there is one).
  const current = baselines[0]
  const rows = inPhaseOrder(phases).map((ph) => {
    const cost = costs.get(ph.phaseId) ?? NO_COST
    const original = baselined ? (ph.originalBudget ?? '0.00') : null
    return {
      phaseId: ph.phaseId,
      phase: ph.phase,
      ...figures(ph.budget, original, cost.committed, cost.actual),
    }
  })
  const total = sumMoney(rows.map((r) => r.budget))
  const totals = figures(
    total,
    baselined ? sumMoney(rows.map((r) => r.originalBudget ?? '0.00')) : null,
    sumMoney(rows.map((r) => r.committed)),
    sumMoney(rows.map((r) => r.actual)),
  )
  const writable = readOnlyReason(p) === null
  const canEdit = hasPermission(ctx.member.permissions, 'projects', 'edit')
  return {
    phases: rows,
    totals,
    baselinedAt: current?.at ?? baseline?.at?.toISOString() ?? null,
    baselinedBy: current
      ? current.by
      : baselined && baseline?.byName
        ? { name: baseline.byName }
        : null,
    canBaseline:
      !baselined &&
      canKeep(p.status) &&
      new Decimal(total).gt(0) &&
      writable &&
      canEdit &&
      // Decision 0035: an Owner or Admin act (Settings edit), as the router checks.
      hasPermission(ctx.member.permissions, 'settings', 'edit'),
    costsFrom: costsSource(ctx),
    baselines,
    // Decision 0038: owners only, as the router checks, and only once some phase moved from its
    // original (review 9).
    canSupersede:
      baselined &&
      new Decimal(total).gt(0) &&
      rows.some((r) => !new Decimal(r.budget).eq(r.originalBudget ?? '0.00')) &&
      writable &&
      canEdit &&
      ctx.member.roleKey === 'owner',
  }
}

export async function getBudget(
  ctx: ServiceContext,
  input: { projectId: string },
): Promise<BudgetView> {
  const p = await loadProject(ctx.db, ctx, input.projectId)
  return budgetView(ctx.db, ctx, p)
}

/**
 * Keep as original budget (projects.edit): once, in construction or later, with a BoQ above ₦0,
 * and only at the total the page showed.
 */
export async function keepOriginalBudget(
  ctx: ServiceContext,
  input: { projectId: string; expectedTotal: string },
): Promise<BudgetView> {
  return ctx.db.transaction(async (tx) => {
    const p = await loadProject(tx, ctx, input.projectId, { lock: true })
    assertWritable(p)
    const state = await budgetState(tx, ctx, p.id)
    if (state.baselinedAt) {
      throw conflict(
        'already_baselined',
        `${p.name} already has an original budget. It's kept once.`,
      )
    }
    if (!canKeep(p.status)) {
      throw conflict(
        'not_started',
        'Start construction first: the original budget is the one you build to.',
      )
    }
    if (new Decimal(state.total).lte(0)) {
      throw conflict('empty_boq', "Add BoQ items first: there's no budget to keep yet.")
    }
    if (!new Decimal(state.total).eq(input.expectedTotal)) {
      const name = await lastChangedBy(tx, ctx.organizationId, p.id, ['projects.boq.item_changed'])
      throw conflict(
        'stale',
        `${name} changed the BoQ a moment ago. Check the new total, then keep it.`,
        { changedByName: name },
      )
    }
    await baselineBudget(tx, ctx, p, 'kept_by_person')
    return budgetView(tx, ctx, p)
  })
}

/** Each phase's budget as the dialog showed it, against the phases now (review 9). */
function sameSplit(
  phases: readonly { id: string; budget: string }[],
  expected: readonly { phaseId: string; budget: string }[],
): boolean {
  const shown = new Map(expected.map((e) => [e.phaseId, e.budget]))
  if (shown.size !== expected.length || shown.size !== phases.length) return false
  return phases.every((ph) => {
    const budget = shown.get(ph.id)
    return budget !== undefined && new Decimal(budget).eq(ph.budget)
  })
}

/**
 * Supersede original budget (projects.edit and an owner, decision 0038): the BoQ as it is now
 * becomes a new version of the original budget, at the total and phase split the dialog showed,
 * with the owner's reason. No second approval (question 4), so every other owner is emailed
 * (security L8); the old version stays in the history, and it's audited. The emails go after
 * commit (the router).
 */
export async function supersedeOriginalBudget(
  ctx: ServiceContext,
  input: SupersedeInput,
): Promise<{ view: BudgetView; emails: EmailMessage[] }> {
  return ctx.db.transaction(async (tx) => {
    const p = await loadProject(tx, ctx, input.projectId, { lock: true })
    assertWritable(p)
    const state = await budgetState(tx, ctx, p.id)
    if (!state.baselinedAt) {
      throw conflict(
        'not_baselined',
        `${p.name} has no original budget yet. Keep one first; there's nothing to supersede.`,
      )
    }
    if (new Decimal(state.total).lte(0)) {
      throw conflict('empty_boq', "Add BoQ items first: there's no budget to keep.")
    }
    const phases = await tx
      .select({
        id: projectPhases.id,
        budget: projectPhases.budget,
        originalBudget: projectPhases.originalBudget,
      })
      .from(projectPhases)
      .where(
        and(
          eq(projectPhases.organizationId, ctx.organizationId),
          eq(projectPhases.projectId, p.id),
        ),
      )
    if (
      !new Decimal(state.total).eq(input.expectedTotal) ||
      !sameSplit(phases, input.expectedPhases)
    ) {
      const name = await lastChangedBy(tx, ctx.organizationId, p.id, [
        'projects.boq.item_changed',
        'projects.boq.imported',
        'projects.boq.import_undone',
      ])
      throw conflict(
        'stale',
        `${name} changed the BoQ a moment ago. Check the new figures, then supersede.`,
        { changedByName: name },
      )
    }
    if (phases.every((ph) => new Decimal(ph.budget).eq(ph.originalBudget ?? '0.00'))) {
      throw conflict(
        'nothing_to_supersede',
        `Every phase of ${p.name} already matches its original budget. There's nothing to supersede.`,
      )
    }
    const { emails } = await supersedeBaseline(tx, ctx, p, input.reason)
    return { view: await budgetView(tx, ctx, p), emails }
  })
}
