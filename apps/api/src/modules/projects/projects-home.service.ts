import {
  addDays,
  byDueThenImpact,
  DUE_SOON_DAYS,
  daysBetween,
  lagosTodayIso,
  MAJOR_LATE_DAYS,
  milestoneStatus,
  OPEN_PROJECT_STATUSES,
  type ProjectQueueItem,
  type ProjectsHome,
  type projectsHomeInput,
} from '@vento/shared'
import { and, asc, desc, eq, inArray, isNull, type SQL, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { runQueries } from '@/db/run-queries'
import { parcels, projectMilestones, projectParcels, projects } from '@/db/schema'
import { blockedParcels, blockedSince } from '@/modules/land/sales-block'
import { projectScope } from './project-access'
import { seesParcel } from './project-parcels-read'
import { behindSql, daysBehindSql, plannedPercentSql } from './project-progress-sql'
import { sitePart } from './projects-home-site'

// The Projects parts of Home (plan §7): the PM's Project progress tile, queue and Milestones
// next 30 days; the MD's Project completion tile and Needs attention items. All follow the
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
  const [[counts], [focus], lateList, dueList, blocked, upcoming, site] = await runQueries(db, [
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

async function executivePart(
  db: DbOrTx,
  ctx: ServiceContext,
  input: Input,
  where: SQL,
  today: string,
): Promise<NonNullable<ProjectsHome['executive']>> {
  const counted = and(where, inArray(projects.status, [...OPEN_PROJECT_STATUSES, 'completed']))
  const [[completion], lateList, blocked] = await runQueries(db, [
    () =>
      db
        .select({
          percent: sql<
            string | null
          >`round(avg(${projects.progressPercent}), 2)::numeric(5, 2)::text`,
          active: sql<number>`count(*)::int`,
          behind: sql<number>`(count(*) filter (where ${open} and ${behindSql(today)}))::int`,
        })
        .from(projects)
        .where(counted),
    () => lateMilestones(db, where, today, MAJOR_LATE_DAYS),
    // Land's own blockers are parcel-wide; with a project chosen, that project's replace them.
    async () => (input.projectId ? blockedItems(db, ctx, where) : []),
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
    completion: {
      percent: completion?.percent ?? null,
      active: completion?.active ?? 0,
      behind: completion?.behind ?? 0,
    },
    attention: { items: items.slice(0, QUEUE_LIMIT), total: lateList.total + blocked.length },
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
