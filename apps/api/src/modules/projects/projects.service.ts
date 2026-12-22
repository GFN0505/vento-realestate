import {
  type ListProjectsOutput,
  lagosTodayIso,
  type listProjectsInput,
  OPEN_PROJECT_STATUSES,
  type ProjectDetail,
  type projectOptionsInput,
} from '@vento/shared'
import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  ne,
  or,
  type SQL,
  sql,
} from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { runQueries } from '@/db/run-queries'
import { projects } from '@/db/schema'
import { likePattern } from '@/lib/like'
import { pageOffset, toPage } from '@/lib/paginate'
import { projectScope } from './project-access'
import { behindSql } from './project-progress-sql'
import { costsOn, projectDetail, rowFacts, rowQuery, toProjectRow } from './project-read'

// Projects (plan §4): the list, the options for the project filter and ⌘K, the detail and the
// name hint. Create is in project-create.service.ts; edits in project-changes.service.ts.

type ListInput = z.output<typeof listProjectsInput>

const open = inArray(projects.status, [...OPEN_PROJECT_STATUSES])

/** The list's chips. `behind` is the SQL twin of the shared rule (parity-tested). */
export function filterCondition(filter: ListInput['filter'], today: string): SQL | undefined {
  const live = isNull(projects.archivedAt)
  switch (filter) {
    case 'in_construction':
      return and(live, eq(projects.status, 'in_construction'))
    case 'behind':
      return and(live, open, behindSql(today))
    case 'planning':
      return and(live, eq(projects.status, 'planning'))
    case 'completed':
      return and(live, inArray(projects.status, ['completed', 'handed_over']))
    case 'archived':
      return isNotNull(projects.archivedAt)
    default:
      return live
  }
}

function searchCondition(q: string | undefined): SQL | undefined {
  if (!q) return undefined
  const pattern = likePattern(q)
  return or(
    ilike(projects.name, pattern),
    ilike(projects.area, pattern),
    ilike(projects.lga, pattern),
  )
}

const SORTS = {
  updated: projects.updatedAt,
  name: sql`lower(${projects.name})`,
  handover: projects.plannedHandoverOn,
  progress: projects.progressPercent,
} as const

/**
 * The projects list: the viewer's companies ∩ the switcher's (decision 0014), the chips, search
 * by name, area or LGA, and the subtitle's counts over everything in view.
 */
export async function listProjects(
  ctx: ServiceContext,
  input: ListInput,
  today: string = lagosTodayIso(),
): Promise<ListProjectsOutput> {
  const inView = and(
    projectScope(ctx),
    input.entityId ? eq(projects.entityId, input.entityId) : undefined,
  )
  const where = and(inView, filterCondition(input.filter, today), searchCondition(input.q))
  const order = input.dir === 'desc' ? desc : asc
  const sortKey = SORTS[input.sort]
  const { limit, offset } = pageOffset(input)
  const [rows, [count], [counts]] = await runQueries(ctx.db, [
    () =>
      rowQuery(ctx.db, today)
        .where(where)
        // Projects without a handover date go last whichever way.
        .orderBy(sql`${order(sortKey)} nulls last`, order(projects.id))
        .limit(limit)
        .offset(offset),
    () => ctx.db.select({ n: sql<number>`count(*)::int` }).from(projects).where(where),
    () =>
      ctx.db
        .select({
          active: sql<number>`(count(*) filter (where ${projects.status} <> 'handed_over'))::int`,
          inConstruction: sql<number>`(count(*) filter (where ${projects.status} = 'in_construction'))::int`,
          planning: sql<number>`(count(*) filter (where ${projects.status} = 'planning'))::int`,
          behind: sql<number>`(count(*) filter (where ${open} and ${behindSql(today)}))::int`,
        })
        .from(projects)
        .where(and(inView, isNull(projects.archivedAt))),
  ])
  const facts = await rowFacts(
    ctx.db,
    ctx.organizationId,
    rows.map((r) => r.id),
  )
  return {
    ...toPage(
      rows.map((r) => toProjectRow(r, facts, today, costsOn(ctx))),
      input,
      count?.n ?? 0,
    ),
    counts: {
      active: counts?.active ?? 0,
      inConstruction: counts?.inConstruction ?? 0,
      planning: counts?.planning ?? 0,
      behind: counts?.behind ?? 0,
    },
  }
}

/** Non-archived projects in scope (∩ `entityId`), by name: the project filter and ⌘K. */
export async function projectOptions(
  ctx: ServiceContext,
  input: z.output<typeof projectOptionsInput>,
) {
  const where = and(
    projectScope(ctx),
    isNull(projects.archivedAt),
    input.entityId ? eq(projects.entityId, input.entityId) : undefined,
    input.q ? ilike(projects.name, likePattern(input.q)) : undefined,
  )
  const { limit, offset } = pageOffset(input)
  const [rows, [count]] = await runQueries(ctx.db, [
    () =>
      ctx.db
        .select({
          id: projects.id,
          name: projects.name,
          entityId: projects.entityId,
          status: projects.status,
        })
        .from(projects)
        .where(where)
        .orderBy(asc(sql`lower(${projects.name})`), asc(projects.id))
        .limit(limit)
        .offset(offset),
    () => ctx.db.select({ n: sql<number>`count(*)::int` }).from(projects).where(where),
  ])
  return toPage(rows, input, count?.n ?? 0)
}

export async function getProject(ctx: ServiceContext, id: string): Promise<ProjectDetail> {
  return projectDetail(ctx.db, ctx, id)
}

/** "There's already a project called … Open it": a non-archived project in scope. */
export async function projectNameTaken(
  ctx: ServiceContext,
  input: { name: string; excludeId?: string | undefined },
): Promise<{ id: string; name: string } | null> {
  const [row] = await ctx.db
    .select({ id: projects.id, name: projects.name })
    .from(projects)
    .where(
      and(
        projectScope(ctx),
        isNull(projects.archivedAt),
        sql`lower(${projects.name}) = lower(${input.name})`,
        input.excludeId ? ne(projects.id, input.excludeId) : undefined,
      ),
    )
    .limit(1)
  return row ?? null
}
