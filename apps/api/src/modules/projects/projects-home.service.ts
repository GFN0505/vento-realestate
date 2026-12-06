import {
  addDays,
  BUDGET_PANEL_LIMIT,
  byDueThenImpact,
  completionFromSums,
  DUE_SOON_DAYS,
  daysBetween,
  lagosTodayIso,
  MAJOR_LATE_DAYS,
  milestoneStatus,
  OPEN_PROJECT_STATUSES,
  overBy,
  type ProjectQueueItem,
  type ProjectsHome,
  type projectsHomeInput,
} from '@vento/shared'
import { and, asc, desc, eq, inArray, isNull, type SQL, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { qualified } from '@/db/qualified'
import { runQueries } from '@/db/run-queries'
import { parcels, projectMilestones, projectParcels, projects } from '@/db/schema'
import { blockedParcels, blockedSince } from '@/modules/land/sales-block'
import { costsSource, projectSpentSql } from './phase-costs'
import { projectScope } from './project-access'
import { seesParcel } from './project-parcels-read'
import {
  behindSql,
  daysBehindSql,
  plannedPercentSql,
  projectBudgetSql,
} from './project-progress-sql'
import { procurementPart } from './projects-home-procurement'
import { sitePart } from './projects-home-site'

// The Projects parts of Home (plan §7): the PM's Project progress tile, queue and Milestones
// next 30 days; the MD's Project completion tile (budget-weighted from slice 3), Needs attention
// items and *Budget variance* panel. All follow the
// company filter and the project filter (an id outside scope gives empty parts, never an error),
// within projectScope. Bounded queries whatever the number of projects. Slice 2's site diary
// parts are in projects-home-site.ts.

type Input = z.output<typeof projectsHomeInput>

const QUEUE_LIMIT = 20
const UPCOMING_LIMIT = 8
const UPCOMING_DAYS = 30

const open = inArray(projects.status, [...OPEN_PROJECT_STATUSES])

/** Not done, and past its planned date or forecast after it. */
const late = (today: string) =>
  sql`${projectMilestones.doneOn} is null and (${projectMilestones.plannedOn} < ${today}::date or ${projectMilestones.forecastOn} > ${projectMilestones.plannedOn})`

const daysLate = (today: string) =>
  sql<number>`(greatest(${today}::date, ${projectMilestones.forecastOn}) - ${projectMilestones.plannedOn})`

const milestoneJoin = and(
  eq(projects.organizationId, projectMilestones.organizationId),
  eq(projects.id, projectMilestones.projectId),
)

function inViewOf(ctx: ServiceContext, input: Input): SQL {
  return and(
    projectScope(ctx),
    isNull(projects.archivedAt),
    input.entityId ? eq(projects.entityId, input.entityId) : undefined,
    input.projectId ? eq(projects.id, input.projectId) : undefined,
  ) as SQL
}

async function lateMilestones(
  db: DbOrTx,
  where: SQL,
  today: string,
  minDays: number,
): Promise<{ rows: LateRow[]; total: number }> {
  const cond = and(where, open, late(today), sql`${daysLate(today)} > ${minDays}`)
  const [rows, [count]] = await runQueries(db, [
    () =>
      db
        .select({
          projectId: projects.id,
          projectName: projects.name,
          milestoneId: projectMilestones.id,
          milestoneName: projectMilestones.name,
          plannedOn: projectMilestones.plannedOn,
          days: daysLate(today),
        })
        .from(projectMilestones)
        .innerJoin(projects, milestoneJoin)
        .where(cond)
        .orderBy(asc(projectMilestones.plannedOn), asc(projectMilestones.id))
        .limit(QUEUE_LIMIT),
    () =>
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(projectMilestones)
        .innerJoin(projects, milestoneJoin)
        .where(cond),
  ])
  return { rows, total: count?.n ?? 0 }
}

type LateRow = {
  projectId: string
  projectName: string
  milestoneId: string
  milestoneName: string
  plannedOn: string
  days: number
}

/** Not late, forecast within 7 days. */
async function dueMilestones(db: DbOrTx, where: SQL, today: string) {
  const cond = and(
    where,
    open,
    isNull(projectMilestones.doneOn),
    sql`${projectMilestones.plannedOn} >= ${today}::date`,
    sql`${projectMilestones.forecastOn} <= ${projectMilestones.plannedOn}`,
    sql`${projectMilestones.forecastOn} <= ${addDays(today, DUE_SOON_DAYS)}::date`,
  )
  const [rows, [count]] = await runQueries(db, [
    () =>
      db
        .select({
          projectId: projects.id,
          projectName: projects.name,
          milestoneId: projectMilestones.id,
          milestoneName: projectMilestones.name,
          forecastOn: projectMilestones.forecastOn,
        })
        .from(projectMilestones)
        .innerJoin(projects, milestoneJoin)
        .where(cond)
        .orderBy(asc(projectMilestones.forecastOn), asc(projectMilestones.id))
        .limit(QUEUE_LIMIT),
    () =>
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(projectMilestones)
        .innerJoin(projects, milestoneJoin)
        .where(cond),
  ])
  return { rows, total: count?.n ?? 0 }
}

/** One item per open project and blocked parcel under it; the parcel named only when visible. */
async function blockedItems(
  db: DbOrTx,
  ctx: ServiceContext,
  where: SQL,
): Promise<ProjectQueueItem[]> {
  const links = await db
    .select({
      projectId: projects.id,
      projectName: projects.name,
      parcelId: parcels.id,
      parcelName: parcels.name,
      parcelEntityId: parcels.entityId,
    })
    .from(projectParcels)
    .innerJoin(
      projects,
      and(
        eq(projects.organizationId, projectParcels.organizationId),
        eq(projects.id, projectParcels.projectId),
      ),
    )
    .innerJoin(
      parcels,
      and(
        eq(parcels.organizationId, projectParcels.organizationId),
        eq(parcels.id, projectParcels.parcelId),
      ),
    )
    .where(and(where, open))
  const ids = [...new Set(links.map((l) => l.parcelId))]
  const [blocks, since] = await runQueries(db, [
    () => blockedParcels(db, ctx, ids),
    () => blockedSince(db, ctx, ids),
  ])
  const landOn = ctx.features.has('land')
  return links.flatMap((l): ProjectQueueItem[] => {
    const block = blocks.get(l.parcelId)
    const due = since.get(l.parcelId)
    if (!block || !due) return []
    const sees = landOn && seesParcel(ctx, l.parcelEntityId)
    return [
      {
        kind: 'parcel_blocked',
        projectId: l.projectId,
        projectName: l.projectName,
        // The served date is Land's fact about a parcel the viewer can't see; the type stays,
        // so the project's own people know why its sales are blocked (plan §13).
        due: sees ? due : null,
        tone: 'rose',
        parcelId: sees ? l.parcelId : null,
        parcelName: sees ? l.parcelName : null,
        encumbranceType: block.type,
      },
    ]
  })
}

/** The site part when the diary isn't available to the organization. */
const NO_SITE = { onSite: null, issues: null, todayOnSite: null, siteQueue: null } as const

async function pmPart(
  db: DbOrTx,
  ctx: ServiceContext,
  where: SQL,
  today: string,
): Promise<NonNullable<ProjectsHome['pm']>> {
  const openInView = and(where, open)
  const [[counts], [focus], lateList, dueList, blocked, upcoming, site, procurement] =
    await runQueries(db, [
      () =>
        db
          .select({
            count: sql<number>`count(*)::int`,
            behind: sql<number>`(count(*) filter (where ${behindSql(today)}))::int`,
          })
          .from(projects)
          .where(openInView),
      () =>
        db
          .select({
            id: projects.id,
            name: projects.name,
            progressPercent: projects.progressPercent,
            plannedPercent: plannedPercentSql(today),
            behind: behindSql(today),
            daysBehind: daysBehindSql(today),
          })
          .from(projects)
          .where(openInView)
          // The furthest behind: behind first, most days late, then most points behind plan.
          .orderBy(
            desc(behindSql(today)),
            sql`${daysBehindSql(today)} desc nulls last`,
            desc(sql`${plannedPercentSql(today)} - ${projects.progressPercent}`),
            asc(projects.id),
          )
          .limit(1),
      () => lateMilestones(db, where, today, 0),
      () => dueMilestones(db, where, today),
      () => blockedItems(db, ctx, where),
      () =>
        db
          .select({
            milestoneId: projectMilestones.id,
            name: projectMilestones.name,
            projectId: projects.id,
            projectName: projects.name,
            plannedOn: projectMilestones.plannedOn,
            forecastOn: projectMilestones.forecastOn,
            isLate: sql<boolean>`${late(today)}`,
          })
          .from(projectMilestones)
          .innerJoin(projects, milestoneJoin)
          .where(
            and(
              openInView,
              isNull(projectMilestones.doneOn),
              sql`${projectMilestones.forecastOn} <= ${addDays(today, UPCOMING_DAYS)}::date`,
            ),
          )
          .orderBy(
            desc(sql`${late(today)}`),
            asc(projectMilestones.forecastOn),
            asc(projectMilestones.id),
          )
          .limit(UPCOMING_LIMIT),
      // The site numbers in the same batch: side by side on the pool, not after it.
      () =>
        ctx.features.has('projects.site_diary')
          ? sitePart(db, ctx, where, today)
          : Promise.resolve(NO_SITE),
      // Slice 4: purchasing, only where the organization has it (plan §6 *Flag behaviour*).
      () =>
        ctx.features.has('projects.procurement')
          ? procurementPart(db, ctx, where, today)
          : Promise.resolve(null),
    ])
  const items: ProjectQueueItem[] = [
    ...lateList.rows.map(
      (r): ProjectQueueItem => ({
        kind: 'milestone_late',
        projectId: r.projectId,
        projectName: r.projectName,
        due: r.plannedOn,
        tone: r.days > MAJOR_LATE_DAYS ? 'rose' : 'amber',
        milestoneId: r.milestoneId,
        milestoneName: r.milestoneName,
        days: r.days,
      }),
    ),
    ...dueList.rows.map(
      (r): ProjectQueueItem => ({
        kind: 'milestone_due',
        projectId: r.projectId,
        projectName: r.projectName,
        due: r.forecastOn,
        tone: 'slate',
        milestoneId: r.milestoneId,
        milestoneName: r.milestoneName,
        days: daysBetween(today, r.forecastOn),
      }),
    ),
    ...blocked,
  ].sort(byDueThenImpact)
  return {
    ...site,
    procurement,
    progress: {
      count: counts?.count ?? 0,
      behind: counts?.behind ?? 0,
      focus: focus ?? null,
    },
    queue: {
      items: items.slice(0, QUEUE_LIMIT),
      total: lateList.total + dueList.total + blocked.length,
    },
    upcoming: upcoming.map((m) => ({
      milestoneId: m.milestoneId,
      name: m.name,
      projectId: m.projectId,
      projectName: m.projectName,
      forecastOn: m.forecastOn,
      status: milestoneStatus({ ...m, doneOn: null }, today),
    })),
  }
}

/**
 * The MD's *Project completion* (question 6): one bounded aggregate over the counted projects,
 * finished in Decimal by completionFromSums. Budgets are the stored phase sums (decision 0034).
 */
async function completionPart(db: DbOrTx, counted: SQL, today: string) {
  const rows = db
    .select({
      percent: sql<string>`${projects.progressPercent}`.as('percent'),
      budget: sql<string>`${projectBudgetSql}`.as('budget'),
      behindNow: sql<boolean>`(${open} and ${behindSql(today)})`.as('behind_now'),
    })
    .from(projects)
    .where(counted)
    .as('counted')
  const [row] = await db
    .select({
      n: sql<number>`count(*)::int`,
      sumPercent: sql<string>`coalesce(sum(${rows.percent}), 0)::text`,
      nWithBudget: sql<number>`(count(*) filter (where ${rows.budget} > 0))::int`,
      sumBudget: sql<string>`coalesce(sum(${rows.budget}) filter (where ${rows.budget} > 0), 0)::text`,
      sumPercentWithBudget: sql<string>`coalesce(sum(${rows.percent}) filter (where ${rows.budget} > 0), 0)::text`,
      sumPercentBudget: sql<string>`coalesce(sum(${rows.percent} * ${rows.budget}) filter (where ${rows.budget} > 0), 0)::text`,
      behind: sql<number>`(count(*) filter (where ${rows.behindNow}))::int`,
    })
    .from(rows)
  const sums = {
    n: row?.n ?? 0,
    sumPercent: row?.sumPercent ?? '0',
    nWithBudget: row?.nWithBudget ?? 0,
    sumBudget: row?.sumBudget ?? '0',
    sumPercentWithBudget: row?.sumPercentWithBudget ?? '0',
    sumPercentBudget: row?.sumPercentBudget ?? '0',
  }
  const { percent, weightedBy } = completionFromSums(sums)
  return { percent, active: sums.n, behind: row?.behind ?? 0, weightedBy }
}

/**
 * The *Budget variance* panel: counted projects with a BoQ, with what's spent against each
 * through the costs seam. The largest overrun first, then the largest budget, at most 6, all
 * ordered in SQL (plan §5 hook 2), so a small project that overran is never left unread.
 */
async function budgetPart(
  db: DbOrTx,
  ctx: ServiceContext,
  counted: SQL,
): Promise<NonNullable<NonNullable<ProjectsHome['executive']>['budget']>> {
  const withBoq = and(counted, sql`${projectBudgetSql} > 0`)
  // Spent is worked out once per project: OFFSET 0 keeps Postgres from inlining the sub-select
  // into the ordering, which would sum each project's PO lines twice.
  const scored = db
    .select({
      projectId: sql<string>`${projects.id}`.as('project_id'),
      name: sql<string>`${projects.name}`.as('name'),
      budget: sql<string>`${projectBudgetSql}`.as('budget'),
      baselinedAt: sql<string | null>`${projects.budgetBaselinedAt}`.as('baselined_at'),
      spent: sql<string>`${projectSpentSql(ctx)}::numeric(14, 2)`.as('spent'),
      originalTotal: sql<string>`(select coalesce(sum(po.original_budget), 0)::numeric(14, 2)
        from project_phases po
        where po.organization_id = ${qualified(projects.organizationId)}
          and po.project_id = ${qualified(projects.id)})`.as('original_total'),
    })
    .from(projects)
    .where(withBoq)
    .offset(0)
    .as('scored')
  const [rows, [count]] = await runQueries(db, [
    () =>
      db
        .select({
          projectId: scored.projectId,
          name: scored.name,
          // Numerics arrive as text; no casts here, or ORDER BY "budget" would sort the text.
          budget: scored.budget,
          baselinedAt: scored.baselinedAt,
          spent: scored.spent,
          originalTotal: scored.originalTotal,
        })
        .from(scored)
        .orderBy(
          desc(sql`greatest(${scored.spent} - ${scored.budget}, 0)`),
          desc(scored.budget),
          asc(scored.projectId),
        )
        .limit(BUDGET_PANEL_LIMIT),
    () => db.select({ n: sql<number>`count(*)::int` }).from(projects).where(withBoq),
  ])
  const items = rows.map((r) => ({
    projectId: r.projectId,
    name: r.name,
    budget: r.budget,
    originalTotal: r.baselinedAt ? r.originalTotal : null,
    spent: r.spent,
    // The shared Decimal rule, so the panel's words match the Budget tab's.
    overBy: overBy(r.spent, r.budget)?.amount ?? null,
  }))
  return { items, total: count?.n ?? 0, costsFrom: costsSource(ctx) }
}

async function executivePart(
  db: DbOrTx,
  ctx: ServiceContext,
  input: Input,
  where: SQL,
  today: string,
): Promise<NonNullable<ProjectsHome['executive']>> {
  const counted = and(
    where,
    inArray(projects.status, [...OPEN_PROJECT_STATUSES, 'completed']),
  ) as SQL
  const [completion, lateList, blocked, budget] = await runQueries(db, [
    () => completionPart(db, counted, today),
    () => lateMilestones(db, where, today, MAJOR_LATE_DAYS),
    // Land's own blockers are parcel-wide; with a project chosen, that project's replace them.
    async () => (input.projectId ? blockedItems(db, ctx, where) : []),
    async () => (ctx.features.has('projects.costs') ? budgetPart(db, ctx, counted) : null),
  ])
  const items: ProjectQueueItem[] = [
    ...lateList.rows.map(
      (r): ProjectQueueItem => ({
        kind: 'milestone_late_major',
        projectId: r.projectId,
        projectName: r.projectName,
        due: r.plannedOn,
        tone: 'rose',
        milestoneId: r.milestoneId,
        milestoneName: r.milestoneName,
        days: r.days,
      }),
    ),
    ...blocked,
  ].sort(byDueThenImpact)
  return {
    completion,
    attention: { items: items.slice(0, QUEUE_LIMIT), total: lateList.total + blocked.length },
    budget,
  }
}

export async function projectsHome(
  ctx: ServiceContext,
  input: Input,
  today: string = lagosTodayIso(),
): Promise<ProjectsHome> {
  const where = inViewOf(ctx, input)
  const [[any], part] = await runQueries(ctx.db, [
    () => ctx.db.select({ id: projects.id }).from(projects).where(where).limit(1),
    async () =>
      input.view === 'pm'
        ? { pm: await pmPart(ctx.db, ctx, where, today), executive: null }
        : { pm: null, executive: await executivePart(ctx.db, ctx, input, where, today) },
  ])
  return { hasProjects: Boolean(any), ...part }
}
