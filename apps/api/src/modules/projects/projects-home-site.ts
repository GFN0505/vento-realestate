import {
  addDays,
  byDueThenImpact,
  isSunday,
  lagosTodayIso,
  type ProjectsHome,
  type SiteQueueItem,
  weekStartOf,
  workersToday,
} from '@vento/shared'
import {
  and,
  asc,
  desc,
  eq,
  gte,
  isNotNull,
  isNull,
  lte,
  notExists,
  type SQL,
  sql,
} from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { runQueries } from '@/db/run-queries'
import { diaryEntries, projectAreas, projectIssues, projects, users } from '@/db/schema'
import { entryProjectJoin } from './diary-access'
import { areaJoin } from './diary-read'
import { openDaysOf } from './issues.service'

// The PM Home's site diary parts (plan §8): *On site today*, *Open issues*, *Today on site* and
// the diary and issue queue items. `where` is Home's view (projectScope, not archived, and the
// company and project filters); every query is bounded whatever the number of projects.

type Pm = NonNullable<ProjectsHome['pm']>
type SitePart = Pick<Pm, 'onSite' | 'issues' | 'todayOnSite' | 'siteQueue'>

const QUEUE_LIMIT = 20
const TODAY_LIMIT = 8
const DESCRIPTION_CHARS = 80

const live = isNull(diaryEntries.archivedAt)

const issueEntryJoin = and(
  eq(diaryEntries.organizationId, projectIssues.organizationId),
  eq(diaryEntries.projectId, projectIssues.projectId),
  eq(diaryEntries.id, projectIssues.entryId),
)

/** Workers per project for one day: each area's latest count, summed (the shared rule). */
function workersByProject(
  rows: {
    projectId: string
    areaId: string | null
    workers: number
    savedAt: Date
    id: string
    entryOn: string
  }[],
  day: string,
): Map<string, number> {
  const byProject = new Map<string, typeof rows>()
  for (const r of rows.filter((x) => x.entryOn === day)) {
    byProject.set(r.projectId, [...(byProject.get(r.projectId) ?? []), r])
  }
  return new Map([...byProject].map(([id, list]) => [id, workersToday(list)]))
}

async function diaryMissing(db: DbOrTx, where: SQL, yesterday: string) {
  // Sites rest on Sundays (plan question 12): nothing is owed for one.
  if (isSunday(yesterday)) return { rows: [], total: 0 }
  const cond = and(
    where,
    eq(projects.status, 'in_construction'),
    notExists(
      db
        .select({ one: sql`1` })
        .from(diaryEntries)
        .where(
          and(
            eq(diaryEntries.organizationId, projects.organizationId),
            eq(diaryEntries.projectId, projects.id),
            eq(diaryEntries.entryOn, yesterday),
            live,
          ),
        ),
    ),
  )
  const [rows, [count]] = await runQueries(db, [
    () =>
      db
        .select({ projectId: projects.id, projectName: projects.name })
        .from(projects)
        .where(cond)
        .orderBy(sql`lower(${projects.name})`, asc(projects.id))
        .limit(QUEUE_LIMIT),
    () => db.select({ n: sql<number>`count(*)::int` }).from(projects).where(cond),
  ])
  return { rows, total: count?.n ?? 0 }
}

async function openIssues(db: DbOrTx, where: SQL) {
  const cond = and(where, live, eq(projectIssues.status, 'open'))
  const [rows, [count]] = await runQueries(db, [
    () =>
      db
        .select({
          issueId: projectIssues.id,
          issueType: projectIssues.type,
          description: projectIssues.description,
          raisedAt: projectIssues.raisedAt,
          projectId: projects.id,
          projectName: projects.name,
          areaName: projectAreas.name,
        })
        .from(projectIssues)
        .innerJoin(diaryEntries, issueEntryJoin)
        .innerJoin(projects, entryProjectJoin)
        .leftJoin(projectAreas, areaJoin)
        .where(cond)
        // Safety first, then the oldest: the queue's sort by due date then tone does the rest.
        .orderBy(sql`(${projectIssues.type} = 'safety') desc`, asc(projectIssues.raisedAt))
        .limit(QUEUE_LIMIT),
    () =>
      db
        .select({
          n: sql<number>`count(*)::int`,
          safety: sql<number>`(count(*) filter (where ${projectIssues.type} = 'safety'))::int`,
          quality: sql<number>`(count(*) filter (where ${projectIssues.type} = 'quality'))::int`,
          other: sql<number>`(count(*) filter (where ${projectIssues.type} = 'other'))::int`,
        })
        .from(projectIssues)
        .innerJoin(diaryEntries, issueEntryJoin)
        .innerJoin(projects, entryProjectJoin)
        .where(cond),
  ])
  return { rows, count }
}

export async function sitePart(
  db: DbOrTx,
  _ctx: ServiceContext,
  where: SQL,
  today: string,
  now: Date = new Date(),
): Promise<SitePart> {
  const yesterday = addDays(today, -1)
  const entryInView = and(where, live)
  const [counted, [week], todayRows, missing, issues] = await runQueries(db, [
    () =>
      db
        .select({
          id: diaryEntries.id,
          projectId: diaryEntries.projectId,
          projectName: projects.name,
          areaId: diaryEntries.areaId,
          workers: diaryEntries.workers,
          savedAt: diaryEntries.savedOnDeviceAt,
          entryOn: diaryEntries.entryOn,
        })
        .from(diaryEntries)
        .innerJoin(projects, entryProjectJoin)
        .where(
          and(entryInView, gte(diaryEntries.entryOn, yesterday), lte(diaryEntries.entryOn, today)),
        ),
    () =>
      db
        .select({ delays: sql<number>`count(*)::int` })
        .from(diaryEntries)
        .innerJoin(projects, entryProjectJoin)
        .where(
          and(
            entryInView,
            isNotNull(diaryEntries.delayReason),
            gte(diaryEntries.entryOn, weekStartOf(today)),
            lte(diaryEntries.entryOn, today),
          ),
        ),
    () =>
      db
        .select({
          entryId: diaryEntries.id,
          projectId: projects.id,
          projectName: projects.name,
          areaId: diaryEntries.areaId,
          areaName: projectAreas.name,
          authorName: users.name,
          savedOnDeviceAt: diaryEntries.savedOnDeviceAt,
          receivedAt: diaryEntries.receivedAt,
          workers: diaryEntries.workers,
          delayReason: diaryEntries.delayReason,
          minutesLost: diaryEntries.minutesLost,
        })
        .from(diaryEntries)
        .innerJoin(projects, entryProjectJoin)
        .innerJoin(users, eq(users.id, diaryEntries.authorUserId))
        .leftJoin(projectAreas, areaJoin)
        .where(and(entryInView, eq(diaryEntries.entryOn, today)))
        .orderBy(desc(diaryEntries.receivedAt), desc(diaryEntries.id))
        .limit(TODAY_LIMIT),
    () => diaryMissing(db, where, yesterday),
    () => openIssues(db, where),
  ])
  const todayByProject = workersByProject(counted, today)
  const names = new Map(counted.map((r) => [r.projectId, r.projectName]))
  const sum = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0)
  const items: SiteQueueItem[] = [
    ...missing.rows.map(
      (r): SiteQueueItem => ({
        kind: 'diary_missing',
        projectId: r.projectId,
        projectName: r.projectName,
        due: yesterday,
        tone: 'amber',
      }),
    ),
    ...issues.rows.map(
      (r): SiteQueueItem => ({
        kind: 'issue_open',
        projectId: r.projectId,
        projectName: r.projectName,
        due: lagosTodayIso(r.raisedAt),
        tone: r.issueType === 'safety' ? 'rose' : 'amber',
        issueId: r.issueId,
        issueType: r.issueType,
        description:
          r.description.length > DESCRIPTION_CHARS
            ? `${r.description.slice(0, DESCRIPTION_CHARS - 1)}…`
            : r.description,
        areaName: r.areaName,
        days: openDaysOf(r.raisedAt, null, now),
      }),
    ),
  ].sort(byDueThenImpact)
  return {
    onSite: {
      workersToday: sum(todayByProject),
      perProject: [...todayByProject]
        .map(([projectId, workers]) => ({ projectId, name: names.get(projectId) ?? '', workers }))
        .sort((a, b) => b.workers - a.workers || a.name.localeCompare(b.name)),
      yesterdayWorkers: sum(workersByProject(counted, yesterday)),
      delaysThisWeek: week?.delays ?? 0,
      entriesToday: counted.filter((r) => r.entryOn === today).length,
    },
    issues: {
      open: issues.count?.n ?? 0,
      byType: {
        safety: issues.count?.safety ?? 0,
        quality: issues.count?.quality ?? 0,
        other: issues.count?.other ?? 0,
      },
    },
    todayOnSite: todayRows.map((r) => ({
      entryId: r.entryId,
      project: { id: r.projectId, name: r.projectName },
      area: r.areaId && r.areaName ? { id: r.areaId, name: r.areaName } : null,
      authorName: r.authorName,
      savedOnDeviceAt: r.savedOnDeviceAt.toISOString(),
      receivedAt: r.receivedAt.toISOString(),
      workers: r.workers,
      delay:
        r.delayReason && r.minutesLost !== null
          ? { reason: r.delayReason, minutesLost: r.minutesLost }
          : null,
    })),
    siteQueue: {
      items: items.slice(0, QUEUE_LIMIT),
      total: missing.total + (issues.count?.n ?? 0),
    },
  }
}
