import {
  DIARY_BACK_DAYS,
  DIARY_PHRASE_KEYS,
  type DiaryDetail,
  type DiaryPhraseKey,
  type DiarySetup,
  type diaryPhotoLinkInput,
  type ListDiaryOutput,
  lagosTodayIso,
  type listDiaryInput,
  MAX_DIARY_PHOTOS,
  OPEN_PROJECT_STATUSES,
} from '@vento/shared'
import { and, asc, eq, exists, gte, inArray, isNotNull, isNull, lte, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { runQueries } from '@/db/run-queries'
import {
  diaryEntries,
  diaryPhotos,
  entities,
  projectAreas,
  projectIssues,
  projects,
  users,
} from '@/db/schema'
import { notFound } from '@/lib/errors'
import { pageOffset, toPage } from '@/lib/paginate'
import { recordAudit } from '@/modules/audit/audit.service'
import { type DownloadLink, signDownload } from '@/modules/files/files.records'
import { entryMetadata, entryProjectJoin, entryTarget, loadEntry } from './diary-access'
import {
  areaJoin,
  diaryDetail,
  entryRowColumns,
  feedOrder,
  liveEntriesInScope,
  toDiaryRows,
} from './diary-read'
import { projectEntityJoin, projectScope } from './project-access'

// The site diary's reads (plan §5): the quick-entry setup the phone caches, the feed (a project's
// tab and the Site diary page) and an entry's detail. Everything within projectScope.

type ListInput = z.output<typeof listDiaryInput>

const SETUP_PROJECTS = 50
const PHRASE_DAYS = 90

/** Phrase keys by this organization's use over the last 90 days, then catalog order. */
async function phraseOrder(ctx: ServiceContext): Promise<DiaryPhraseKey[]> {
  const used = await ctx.db.execute<{ key: string; uses: number }>(sql`
    select k.key, count(*)::int as uses
    from ${diaryEntries} d, unnest(d.phrase_keys) as k(key)
    where d.organization_id = ${ctx.organizationId}
      and d.received_at > now() - make_interval(days => ${PHRASE_DAYS})
    group by k.key
  `)
  const uses = new Map(used.rows.map((r) => [r.key, r.uses]))
  const catalog = DIARY_PHRASE_KEYS.map((key, i) => ({ key, i, n: uses.get(key) ?? 0 }))
  return catalog.sort((a, b) => b.n - a.n || a.i - b.i).map((p) => p.key)
}

/** What the quick-entry form needs (cached on the phone for offline use). */
export async function diarySetup(ctx: ServiceContext): Promise<DiarySetup> {
  const open = await ctx.db
    .select({
      id: projects.id,
      name: projects.name,
      entityName: entities.name,
      status: projects.status,
    })
    .from(projects)
    .innerJoin(entities, projectEntityJoin)
    .where(
      and(
        projectScope(ctx),
        isNull(projects.archivedAt),
        sql`${entities.status} <> 'archived'`,
        inArray(projects.status, [...OPEN_PROJECT_STATUSES]),
      ),
    )
    .orderBy(
      sql`(${projects.status} = 'in_construction') desc`,
      sql`lower(${projects.name})`,
      asc(projects.id),
    )
    .limit(SETUP_PROJECTS)
  const ids = open.map((p) => p.id)
  const [areas, last, phrases] = await runQueries(ctx.db, [
    async () =>
      ids.length === 0
        ? []
        : ctx.db
            .select({
              id: projectAreas.id,
              projectId: projectAreas.projectId,
              name: projectAreas.name,
            })
            .from(projectAreas)
            .where(
              and(
                eq(projectAreas.organizationId, ctx.organizationId),
                inArray(projectAreas.projectId, ids),
                isNull(projectAreas.archivedAt),
              ),
            )
            .orderBy(asc(projectAreas.sortOrder), sql`lower(${projectAreas.name})`),
    async () =>
      ids.length === 0
        ? []
        : // Each area's latest live entry (Site-wide is the null area).
          ctx.db
            .selectDistinctOn([diaryEntries.projectId, diaryEntries.areaId], {
              projectId: diaryEntries.projectId,
              areaId: diaryEntries.areaId,
              workers: diaryEntries.workers,
              on: diaryEntries.entryOn,
            })
            .from(diaryEntries)
            .where(
              and(
                eq(diaryEntries.organizationId, ctx.organizationId),
                inArray(diaryEntries.projectId, ids),
                isNull(diaryEntries.archivedAt),
              ),
            )
            .orderBy(
              diaryEntries.projectId,
              diaryEntries.areaId,
              sql`${diaryEntries.entryOn} desc`,
              sql`${diaryEntries.savedOnDeviceAt} desc`,
            ),
    () => phraseOrder(ctx),
  ])
  return {
    today: lagosTodayIso(),
    projects: open.map((p) => ({
      ...p,
      areas: areas.filter((a) => a.projectId === p.id).map((a) => ({ id: a.id, name: a.name })),
      lastWorkers: last
        .filter((l) => l.projectId === p.id)
        .map((l) => ({ areaId: l.areaId, workers: l.workers, on: l.on })),
    })),
    phrases,
    maxPhotos: MAX_DIARY_PHOTOS,
    backDays: DIARY_BACK_DAYS,
  }
}

function filterCondition(ctx: ServiceContext, filter: ListInput['filter']) {
  switch (filter) {
    case 'delays':
      return isNotNull(diaryEntries.delayReason)
    case 'issues':
      return exists(
        ctx.db
          .select({ one: sql`1` })
          .from(projectIssues)
          .where(
            and(
              eq(projectIssues.organizationId, diaryEntries.organizationId),
              eq(projectIssues.entryId, diaryEntries.id),
            ),
          ),
      )
    case 'mine':
      return eq(diaryEntries.authorUserId, ctx.user.id)
    default:
      return undefined
  }
}

/**
 * The feed: live entries in scope ∩ the project and company filters, newest day first. A
 * project outside scope gives an empty list. Entries of an archived project show only on its
 * own tab (`projectId`).
 */
export async function listDiary(ctx: ServiceContext, input: ListInput): Promise<ListDiaryOutput> {
  const where = and(
    liveEntriesInScope(ctx, { withArchivedProjects: Boolean(input.projectId) }),
    input.projectId ? eq(diaryEntries.projectId, input.projectId) : undefined,
    input.entityId ? eq(projects.entityId, input.entityId) : undefined,
    input.from ? gte(diaryEntries.entryOn, input.from) : undefined,
    input.to ? lte(diaryEntries.entryOn, input.to) : undefined,
    filterCondition(ctx, input.filter),
  )
  const { limit, offset } = pageOffset(input)
  const [rows, [count]] = await runQueries(ctx.db, [
    () =>
      ctx.db
        .select(entryRowColumns)
        .from(diaryEntries)
        .innerJoin(projects, entryProjectJoin)
        .innerJoin(users, eq(users.id, diaryEntries.authorUserId))
        .leftJoin(projectAreas, areaJoin)
        .where(where)
        .orderBy(...feedOrder)
        .limit(limit)
        .offset(offset),
    () =>
      ctx.db
        .select({ n: sql<number>`count(*)::int` })
        .from(diaryEntries)
        .innerJoin(projects, entryProjectJoin)
        .where(where),
  ])
  const target = input.projectId
    ? { type: 'project', id: input.projectId, label: rows[0]?.projectName ?? null }
    : { type: 'site_diary', label: 'Site diary' }
  const items = await toDiaryRows(ctx.db, ctx, rows, target)
  return toPage(items, input, count?.n ?? 0)
}

export async function getDiaryEntry(ctx: ServiceContext, id: string): Promise<DiaryDetail> {
  return diaryDetail(ctx.db, ctx, id)
}

/**
 * A 5-minute link to one photo (the full file), for anyone who can view the project. A hidden
 * photo, or one outside scope, is NOT_FOUND. Audited in the same transaction; never names a file.
 */
export async function diaryPhotoLink(
  ctx: ServiceContext,
  input: z.output<typeof diaryPhotoLinkInput>,
): Promise<DownloadLink> {
  return ctx.db.transaction(async (tx) => {
    const [photo] = await tx
      .select({
        fileId: diaryPhotos.fileId,
        entryId: diaryPhotos.entryId,
        position: diaryPhotos.position,
      })
      .from(diaryPhotos)
      .innerJoin(
        diaryEntries,
        and(
          eq(diaryEntries.organizationId, diaryPhotos.organizationId),
          eq(diaryEntries.id, diaryPhotos.entryId),
        ),
      )
      .innerJoin(projects, entryProjectJoin)
      .where(
        and(projectScope(ctx), eq(diaryPhotos.id, input.photoId), isNull(diaryPhotos.hiddenAt)),
      )
    if (!photo) throw notFound()
    const entry = await loadEntry(tx, ctx, photo.entryId)
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'projects.file.link_issued',
      actor: actorOf(ctx),
      target: entryTarget(entry),
      metadata: {
        ...entryMetadata(entry),
        purpose: 'site_photo',
        photoId: input.photoId,
        disposition: input.disposition,
        count: 1,
      },
    })
    return signDownload({ ...ctx, db: tx }, photo.fileId, {
      purpose: 'site_photo',
      disposition: input.disposition,
      filename: `${entry.projectName} · ${entry.entryOn} · photo ${photo.position + 1}`,
    })
  })
}
