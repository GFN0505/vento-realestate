import {
  daysBetween,
  type IssueRow,
  type ListIssuesOutput,
  lagosTodayIso,
  type listIssuesInput,
} from '@vento/shared'
import { aliasedTable, and, asc, desc, eq, isNull, type SQL, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { runQueries } from '@/db/run-queries'
import {
  diaryEntries,
  diaryPhotos,
  projectAreas,
  projectIssues,
  projects,
  users,
} from '@/db/schema'
import { notFound } from '@/lib/errors'
import { pageOffset, toPage } from '@/lib/paginate'
import { recordAudit } from '@/modules/audit/audit.service'
import {
  assertEntryActive,
  entryMetadata,
  entryProjectJoin,
  entryReadOnly,
  loadEntry,
} from './diary-access'
import { signPhotoFiles } from './diary-photos'
import { areaJoin, liveEntriesInScope } from './diary-read'
import { issueTarget } from './diary-words'
import { projectScope } from './project-access'

// Site issues (plan §2): raised inside a diary entry, at most one per entry; `open → resolved`
// and back (Undo, Reopen), each move audited. An issue on an archived entry leaves every list
// and comes back with it. Within projectScope, like its entry.

type ListInput = z.output<typeof listIssuesInput>

const raisers = aliasedTable(users, 'raisers')
const resolvers = aliasedTable(users, 'resolvers')

const issueEntryJoin = and(
  eq(diaryEntries.organizationId, projectIssues.organizationId),
  eq(diaryEntries.projectId, projectIssues.projectId),
  eq(diaryEntries.id, projectIssues.entryId),
)

/** Visible photos only: a hidden issue photo simply isn't shown (plan §5). */
const photoJoin = and(
  eq(diaryPhotos.organizationId, projectIssues.organizationId),
  eq(diaryPhotos.entryId, projectIssues.entryId),
  eq(diaryPhotos.id, projectIssues.photoId),
  isNull(diaryPhotos.hiddenAt),
)

const rowColumns = {
  id: projectIssues.id,
  projectId: projectIssues.projectId,
  projectName: projects.name,
  areaId: diaryEntries.areaId,
  areaName: projectAreas.name,
  type: projectIssues.type,
  description: projectIssues.description,
  status: projectIssues.status,
  raisedByName: raisers.name,
  raisedAt: projectIssues.raisedAt,
  resolvedByName: resolvers.name,
  resolvedAt: projectIssues.resolvedAt,
  entryId: projectIssues.entryId,
  photoId: diaryPhotos.id,
  thumbFileId: diaryPhotos.thumbFileId,
}

type Row = {
  id: string
  projectId: string
  projectName: string
  areaId: string | null
  areaName: string | null
  type: IssueRow['type']
  description: string
  status: IssueRow['status']
  raisedByName: string
  raisedAt: Date
  resolvedByName: string | null
  resolvedAt: Date | null
  entryId: string
  photoId: string | null
  thumbFileId: string | null
}

function rowsQuery(
  db: DbOrTx,
  where: SQL | undefined,
  page?: { limit: number; offset: number },
): Promise<Row[]> {
  const query = db
    .select(rowColumns)
    .from(projectIssues)
    .innerJoin(diaryEntries, issueEntryJoin)
    .innerJoin(projects, entryProjectJoin)
    .innerJoin(raisers, eq(raisers.id, projectIssues.raisedByUserId))
    .leftJoin(resolvers, eq(resolvers.id, projectIssues.resolvedByUserId))
    .leftJoin(projectAreas, areaJoin)
    .leftJoin(diaryPhotos, photoJoin)
    .where(where)
    .$dynamic()
  if (!page) return query
  return query
    .orderBy(asc(projectIssues.status), desc(projectIssues.raisedAt), desc(projectIssues.id))
    .limit(page.limit)
    .offset(page.offset)
}

/** Whole Lagos days from raising to now (or to when it was resolved). */
export function openDaysOf(raisedAt: Date, resolvedAt: Date | null, now: Date): number {
  return Math.max(0, daysBetween(lagosTodayIso(raisedAt), lagosTodayIso(resolvedAt ?? now)))
}

async function toRows(
  db: DbOrTx,
  ctx: ServiceContext,
  rows: Row[],
  target: { type: string; id?: string | null; label?: string | null },
  now: Date,
): Promise<IssueRow[]> {
  const links = await signPhotoFiles(
    db,
    ctx,
    rows.flatMap((r) => (r.thumbFileId ? [r.thumbFileId] : [])),
    { target, meta: {} },
  )
  return rows.map((r) => {
    const url = r.thumbFileId ? links.urls.get(r.thumbFileId) : undefined
    return {
      id: r.id,
      project: { id: r.projectId, name: r.projectName },
      area: r.areaId && r.areaName ? { id: r.areaId, name: r.areaName } : null,
      type: r.type,
      description: r.description,
      status: r.status,
      raisedBy: { name: r.raisedByName },
      raisedAt: r.raisedAt.toISOString(),
      openDays: openDaysOf(r.raisedAt, r.resolvedAt, now),
      resolvedBy: r.resolvedByName ? { name: r.resolvedByName } : null,
      resolvedAt: r.resolvedAt ? r.resolvedAt.toISOString() : null,
      entryId: r.entryId,
      thumb: url && r.photoId ? { photoId: r.photoId, url } : null,
      linksExpireAt: url ? links.expiresAt : null,
    }
  })
}

/**
 * Issues on live entries in scope ∩ the project and company filters. Open first, newest first;
 * `counts` are the open ones by type, whatever the status and type chosen.
 */
export async function listIssues(
  ctx: ServiceContext,
  input: ListInput,
  now: Date = new Date(),
): Promise<ListIssuesOutput> {
  const inView = and(
    liveEntriesInScope(ctx, { withArchivedProjects: Boolean(input.projectId) }),
    input.projectId ? eq(projectIssues.projectId, input.projectId) : undefined,
    input.entityId ? eq(projects.entityId, input.entityId) : undefined,
  )
  const where = and(
    inView,
    input.status === 'all' ? undefined : eq(projectIssues.status, input.status),
    input.type ? eq(projectIssues.type, input.type) : undefined,
  )
  const { limit, offset } = pageOffset(input)
  const [rows, [count], [counts]] = await runQueries(ctx.db, [
    () => rowsQuery(ctx.db, where, { limit, offset }),
    () =>
      ctx.db
        .select({ n: sql<number>`count(*)::int` })
        .from(projectIssues)
        .innerJoin(diaryEntries, issueEntryJoin)
        .innerJoin(projects, entryProjectJoin)
        .where(where),
    () =>
      ctx.db
        .select({
          open: sql<number>`count(*)::int`,
          safety: sql<number>`(count(*) filter (where ${projectIssues.type} = 'safety'))::int`,
          quality: sql<number>`(count(*) filter (where ${projectIssues.type} = 'quality'))::int`,
          other: sql<number>`(count(*) filter (where ${projectIssues.type} = 'other'))::int`,
        })
        .from(projectIssues)
        .innerJoin(diaryEntries, issueEntryJoin)
        .innerJoin(projects, entryProjectJoin)
        .where(and(inView, eq(projectIssues.status, 'open'))),
  ])
  const target = input.projectId
    ? { type: 'project', id: input.projectId, label: rows[0]?.projectName ?? null }
    : { type: 'site_diary', label: 'Site issues' }
  const items = await toRows(ctx.db, ctx, rows, target, now)
  return {
    ...toPage(items, input, count?.n ?? 0),
    counts: {
      open: counts?.open ?? 0,
      safety: counts?.safety ?? 0,
      quality: counts?.quality ?? 0,
      other: counts?.other ?? 0,
    },
  }
}

/**
 * One issue, as a list row, for a link to it (plan §4). Scoped like `diary.get`: through
 * projectScope only, so an issue on an archived entry or project still opens by link; outside
 * scope or in another organization it is NOT_FOUND. Its thumbnail link follows the list's rules
 * (none for a hidden photo; audited once when signed).
 */
export async function getIssue(
  ctx: ServiceContext,
  id: string,
  now: Date = new Date(),
): Promise<IssueRow> {
  const [row] = await rowsQuery(ctx.db, and(projectScope(ctx), eq(projectIssues.id, id)))
  if (!row) throw notFound()
  const [out] = await toRows(
    ctx.db,
    ctx,
    [row],
    issueTarget({ id, type: row.type, projectName: row.projectName }),
    now,
  )
  if (!out) throw notFound()
  return out
}

/** Resolve (Undo is reopen). Twice answers it as it is. */
export async function resolveIssue(
  ctx: ServiceContext,
  id: string,
  now: Date = new Date(),
): Promise<IssueRow> {
  return setStatus(ctx, id, 'resolved', now)
}

export async function reopenIssue(
  ctx: ServiceContext,
  id: string,
  now: Date = new Date(),
): Promise<IssueRow> {
  return setStatus(ctx, id, 'open', now)
}

async function setStatus(
  ctx: ServiceContext,
  id: string,
  status: 'open' | 'resolved',
  now: Date,
): Promise<IssueRow> {
  return ctx.db.transaction(async (tx) => {
    const [issue] = await tx
      .select({ entryId: projectIssues.entryId, type: projectIssues.type })
      .from(projectIssues)
      .where(and(eq(projectIssues.organizationId, ctx.organizationId), eq(projectIssues.id, id)))
    if (!issue) throw notFound()
    // Scope through the entry (NOT_FOUND outside it), then the locks: project, company, entry.
    const entry = await loadEntry(tx, ctx, issue.entryId, { lock: true })
    entryReadOnly(entry)
    assertEntryActive(entry)
    const [row] = await tx
      .update(projectIssues)
      .set(
        status === 'resolved'
          ? { status, resolvedAt: now, resolvedByUserId: ctx.user.id }
          : { status, resolvedAt: null, resolvedByUserId: null },
      )
      .where(
        and(
          eq(projectIssues.organizationId, ctx.organizationId),
          eq(projectIssues.id, id),
          sql`${projectIssues.status} <> ${status}`,
        ),
      )
      .returning({ id: projectIssues.id })
    if (row) {
      await recordAudit(tx, {
        organizationId: ctx.organizationId,
        action: status === 'resolved' ? 'projects.issue.resolved' : 'projects.issue.reopened',
        actor: actorOf(ctx),
        target: issueTarget({ id, type: issue.type, projectName: entry.projectName }),
        before: { issueStatus: status === 'resolved' ? 'Open' : 'Resolved' },
        after: { issueStatus: status === 'resolved' ? 'Resolved' : 'Open' },
        metadata: { ...entryMetadata(entry), entryId: entry.id, issueType: issue.type },
      })
    }
    const [fresh] = await rowsQuery(
      tx,
      and(eq(projectIssues.organizationId, ctx.organizationId), eq(projectIssues.id, id)),
    )
    if (!fresh) throw notFound()
    const [out] = await toRows(
      tx,
      ctx,
      [fresh],
      issueTarget({ id, type: issue.type, projectName: entry.projectName }),
      now,
    )
    if (!out) throw notFound()
    return out
  })
}
