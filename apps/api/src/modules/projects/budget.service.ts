import {
  BASELINE_STATUSES,
  type BudgetView,
  Decimal,
  hasPermission,
  inPhaseOrder,
  overBy,
  type ProjectStatus,
  remaining,
  sumMoney,
  toMoneyString,
  usedPercent,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { runQueries } from '@/db/run-queries'
import { projectPhases, projects, users } from '@/db/schema'
import { conflict } from '@/lib/errors'
import { baselineBudget, budgetState } from './budget-writes'
import { COSTS_SOURCE, NO_COST, phaseCosts } from './phase-costs'
import {
  assertWritable,
  lastChangedBy,
  loadProject,
  type ProjectRecord,
  readOnlyReason,
} from './project-access'

// Budget vs actual (plan §2, §5): per phase and in total, budget (the BoQ), original (when kept),
// committed and actual (through phaseCosts, ₦0 until purchasing), spent, remaining and % used.
// Keep as original budget is the person's way to baseline a project that started construction
// before its BoQ (question 7).

type ReadCtx = Pick<ServiceContext, 'organizationId' | 'member'>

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

/** The *Budget vs actual* tab. */
export async function budgetView(db: DbOrTx, ctx: ReadCtx, p: ProjectRecord): Promise<BudgetView> {
  const org = ctx.organizationId
  const [phases, [baseline], costs] = await runQueries(db, [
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
    () => phaseCosts(db, org, [p.id]),
  ])
  const baselined = Boolean(baseline?.at)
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
  return {
    phases: rows,
    totals,
    baselinedAt: baseline?.at?.toISOString() ?? null,
    baselinedBy: baselined && baseline?.byName ? { name: baseline.byName } : null,
    canBaseline:
      !baselined &&
      canKeep(p.status) &&
      new Decimal(total).gt(0) &&
      readOnlyReason(p) === null &&
      hasPermission(ctx.member.permissions, 'projects', 'edit') &&
      // Decision 0035: an Owner or Admin act (Settings edit), as the router checks.
      hasPermission(ctx.member.permissions, 'settings', 'edit'),
    costsFrom: COSTS_SOURCE,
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
