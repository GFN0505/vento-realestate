import {
  type DiaryDelayReason,
  type DiaryDetail,
  type DiaryPhraseKey,
  type DiaryRow,
  editableUntil,
  type IssueDetail,
} from '@vento/shared'
import { aliasedTable, and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import {
  diaryEntries,
  diaryPhotos,
  projectAreas,
  projectIssues,
  projects,
  users,
} from '@/db/schema'
import { notFound } from '@/lib/errors'
import {
  entryProjectJoin,
  entryTarget,
  isAuthorInWindow,
  loadEntry,
  mayChangeEntry,
} from './diary-access'
import { type SignedBatch, signPhotoFiles } from './diary-photos'
import { projectScope } from './project-access'

// Reading diary entries (plan §5): the feed's rows and an entry's detail, each with its photos'
// thumbnails as 5-minute links signed in one batch. Hidden photos are counted out of the feed
// and shown without a link in the detail.

const ROW_TEXT = 280
const ROW_THUMBS = 3

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null)
const num = (v: string | null): number | null => (v === null ? null : Number(v))

export const areaJoin = and(
  eq(projectAreas.organizationId, diaryEntries.organizationId),
  eq(projectAreas.projectId, diaryEntries.projectId),
  eq(projectAreas.id, diaryEntries.areaId),
)

/** What a feed row and a detail read from the entry itself. */
export const entryRowColumns = {
  id: diaryEntries.id,
  projectId: diaryEntries.projectId,
  projectName: projects.name,
  areaId: diaryEntries.areaId,
  areaName: projectAreas.name,
  entryOn: diaryEntries.entryOn,
  savedOnDeviceAt: diaryEntries.savedOnDeviceAt,
  receivedAt: diaryEntries.receivedAt,
  queued: diaryEntries.queued,
  authorName: users.name,
  workDone: diaryEntries.workDone,
  workers: diaryEntries.workers,
  delayReason: diaryEntries.delayReason,
  minutesLost: diaryEntries.minutesLost,
  delayNote: diaryEntries.delayNote,
  archivedAt: diaryEntries.archivedAt,
}

export type EntryRowData = {
  id: string
  projectId: string
  projectName: string
  areaId: string | null
  areaName: string | null
  entryOn: string
  savedOnDeviceAt: Date
  receivedAt: Date
  queued: boolean
  authorName: string
  workDone: string
  workers: number
  delayReason: DiaryDelayReason | null
  minutesLost: number | null
  delayNote: string | null
  archivedAt: Date | null
}

type PhotoData = {
  id: string
  entryId: string
  position: number
  fileId: string
  thumbFileId: string
  takenAt: Date | null
  timeSource: 'photo' | 'device' | null
  latitude: string | null
  longitude: string | null
  accuracyM: number | null
  locationSource: 'photo' | 'device' | 'none'
  hiddenAt: Date | null
  hiddenReason: string | null
  hiddenByName: string | null
}

const hiders = aliasedTable(users, 'hiders')

async function photosOf(db: DbOrTx, ctx: ServiceContext, entryIds: string[]): Promise<PhotoData[]> {
  if (entryIds.length === 0) return []
  return db
    .select({
      id: diaryPhotos.id,
      entryId: diaryPhotos.entryId,
      position: diaryPhotos.position,
      fileId: diaryPhotos.fileId,
      thumbFileId: diaryPhotos.thumbFileId,
      takenAt: diaryPhotos.takenAt,
      timeSource: diaryPhotos.timeSource,
      latitude: diaryPhotos.latitude,
      longitude: diaryPhotos.longitude,
      accuracyM: diaryPhotos.accuracyM,
      locationSource: diaryPhotos.locationSource,
      hiddenAt: diaryPhotos.hiddenAt,
      hiddenReason: diaryPhotos.hiddenReason,
      hiddenByName: hiders.name,
    })
    .from(diaryPhotos)
    .leftJoin(hiders, eq(hiders.id, diaryPhotos.hiddenByUserId))
    .where(
      and(
        eq(diaryPhotos.organizationId, ctx.organizationId),
        inArray(diaryPhotos.entryId, entryIds),
      ),
    )
    .orderBy(asc(diaryPhotos.entryId), asc(diaryPhotos.position))
}

const raisers = aliasedTable(users, 'raisers')
const resolvers = aliasedTable(users, 'resolvers')

type IssueData = {
  id: string
  entryId: string
  type: IssueDetail['type']
  description: string
  status: IssueDetail['status']
  photoId: string | null
  raisedByName: string
  raisedAt: Date
  resolvedByName: string | null
  resolvedAt: Date | null
}

async function issuesOf(db: DbOrTx, ctx: ServiceContext, entryIds: string[]): Promise<IssueData[]> {
  if (entryIds.length === 0) return []
  return db
    .select({
      id: projectIssues.id,
      entryId: projectIssues.entryId,
      type: projectIssues.type,
      description: projectIssues.description,
      status: projectIssues.status,
      photoId: projectIssues.photoId,
      raisedByName: raisers.name,
      raisedAt: projectIssues.raisedAt,
      resolvedByName: resolvers.name,
      resolvedAt: projectIssues.resolvedAt,
    })
    .from(projectIssues)
    .innerJoin(raisers, eq(raisers.id, projectIssues.raisedByUserId))
    .leftJoin(resolvers, eq(resolvers.id, projectIssues.resolvedByUserId))
    .where(
      and(
        eq(projectIssues.organizationId, ctx.organizationId),
        inArray(projectIssues.entryId, entryIds),
      ),
    )
}

function baseRow(
  e: EntryRowData,
  photos: PhotoData[],
  issue: IssueData | undefined,
  links: SignedBatch,
): DiaryRow {
  const visible = photos.filter((p) => !p.hiddenAt)
  const thumbs = visible.slice(0, ROW_THUMBS).flatMap((p) => {
    const url = links.urls.get(p.thumbFileId)
    return url ? [{ photoId: p.id, url }] : []
  })
  return {
    id: e.id,
    project: { id: e.projectId, name: e.projectName },
    area: e.areaId && e.areaName ? { id: e.areaId, name: e.areaName } : null,
    entryOn: e.entryOn,
    savedOnDeviceAt: e.savedOnDeviceAt.toISOString(),
    receivedAt: e.receivedAt.toISOString(),
    queued: e.queued,
    author: { name: e.authorName },
    workDone: e.workDone.length > ROW_TEXT ? `${e.workDone.slice(0, ROW_TEXT - 1)}…` : e.workDone,
    workers: e.workers,
    delay:
      e.delayReason && e.minutesLost !== null
        ? { reason: e.delayReason, minutesLost: e.minutesLost, note: e.delayNote }
        : null,
    photoCount: visible.length,
    thumbs,
    linksExpireAt: thumbs.length ? links.expiresAt : null,
    issue: issue ? { id: issue.id, type: issue.type, status: issue.status } : null,
    archivedAt: iso(e.archivedAt),
  }
}

const group = <T extends { entryId: string }>(rows: T[]) => {
  const map = new Map<string, T[]>()
  for (const r of rows) map.set(r.entryId, [...(map.get(r.entryId) ?? []), r])
  return map
}

/**
 * Feed rows for entries already chosen (in scope, in order): their photos and issues in two
 * queries, the first three visible thumbnails signed in one audited batch.
 */
export async function toDiaryRows(
  db: DbOrTx,
  ctx: ServiceContext,
  entries: EntryRowData[],
  auditTarget: { type: string; id?: string | null; label?: string | null },
): Promise<DiaryRow[]> {
  const ids = entries.map((e) => e.id)
  const photos = group(await photosOf(db, ctx, ids))
  const issues = new Map((await issuesOf(db, ctx, ids)).map((i) => [i.entryId, i]))
  const thumbIds = entries.flatMap((e) =>
    (photos.get(e.id) ?? [])
      .filter((p) => !p.hiddenAt)
      .slice(0, ROW_THUMBS)
      .map((p) => p.thumbFileId),
  )
  const links = await signPhotoFiles(db, ctx, thumbIds, { target: auditTarget, meta: {} })
  return entries.map((e) => baseRow(e, photos.get(e.id) ?? [], issues.get(e.id), links))
}

/** An entry's detail, archived or not, within scope; NOT_FOUND outside it. */
export async function diaryDetail(
  db: DbOrTx,
  ctx: ServiceContext,
  id: string,
  now: Date = new Date(),
): Promise<DiaryDetail> {
  const record = await loadEntry(db, ctx, id)
  const [e] = await db
    .select({
      ...entryRowColumns,
      phraseKeys: diaryEntries.phraseKeys,
      latitude: diaryEntries.latitude,
      longitude: diaryEntries.longitude,
      locationAccuracyM: diaryEntries.locationAccuracyM,
      locatedAt: diaryEntries.locatedAt,
      version: diaryEntries.version,
      deviceClockAdjusted: diaryEntries.deviceClockAdjusted,
    })
    .from(diaryEntries)
    .innerJoin(projects, entryProjectJoin)
    .innerJoin(users, eq(users.id, diaryEntries.authorUserId))
    .leftJoin(projectAreas, areaJoin)
    .where(and(projectScope(ctx), eq(diaryEntries.id, id)))
  if (!e) throw notFound()
  const photos = await photosOf(db, ctx, [id])
  const [issue] = await issuesOf(db, ctx, [id])
  const visible = photos.filter((p) => !p.hiddenAt)
  const links = await signPhotoFiles(
    db,
    ctx,
    visible.map((p) => p.thumbFileId),
    {
      target: entryTarget(record),
      meta: { projectId: record.projectId, entityId: record.entityId },
    },
  )
  const row = baseRow(e, photos, issue, links)
  const writable = !record.projectArchivedAt && !record.entityArchived
  const creates = ctx.member.permissions.projects.includes('create')
  const changes = creates && writable && mayChangeEntry(ctx, record, now)
  const issuePhotoVisible = issue?.photoId ? visible.some((p) => p.id === issue.photoId) : false
  return {
    ...row,
    workDone: e.workDone,
    phraseKeys: e.phraseKeys as DiaryPhraseKey[],
    location:
      e.latitude !== null && e.longitude !== null && e.locationAccuracyM !== null && e.locatedAt
        ? {
            lat: Number(e.latitude),
            lng: Number(e.longitude),
            accuracyM: e.locationAccuracyM,
            at: e.locatedAt.toISOString(),
          }
        : null,
    version: e.version,
    editableUntil: editableUntil(e.receivedAt).toISOString(),
    deviceClockAdjusted: e.deviceClockAdjusted,
    // A hidden photo's processing is restricted (NDPA): no link, and no time or place either.
    photos: photos.map((p) => ({
      id: p.id,
      position: p.position,
      takenAt: p.hiddenAt ? null : iso(p.takenAt),
      timeSource: p.hiddenAt ? null : p.timeSource,
      location:
        !p.hiddenAt && p.latitude !== null && p.longitude !== null && p.accuracyM !== null
          ? { lat: num(p.latitude) ?? 0, lng: num(p.longitude) ?? 0, accuracyM: p.accuracyM }
          : null,
      locationSource: p.locationSource,
      hidden:
        p.hiddenAt && p.hiddenReason
          ? {
              reason: p.hiddenReason,
              byName: p.hiddenByName ?? 'Someone',
              at: p.hiddenAt.toISOString(),
            }
          : null,
      thumbUrl: p.hiddenAt ? null : (links.urls.get(p.thumbFileId) ?? null),
    })),
    issue: issue
      ? {
          id: issue.id,
          type: issue.type,
          description: issue.description,
          status: issue.status,
          photoId: issuePhotoVisible ? issue.photoId : null,
          raisedBy: { name: issue.raisedByName },
          raisedAt: issue.raisedAt.toISOString(),
          resolvedBy: issue.resolvedByName ? { name: issue.resolvedByName } : null,
          resolvedAt: iso(issue.resolvedAt),
        }
      : null,
    can: {
      edit: creates && writable && !record.archivedAt && isAuthorInWindow(ctx, record, now),
      archive: changes && !record.archivedAt,
      restore:
        creates &&
        writable &&
        Boolean(record.archivedAt) &&
        mayChangeEntry(ctx, record, now, record.archivedByUserId),
      hidePhotos: changes && !record.archivedAt,
    },
  }
}

/**
 * Live (not archived) entries in scope: the base of every list and count. Entries of archived
 * projects stay readable on the project's own tab (`withArchivedProjects`), nowhere else.
 */
export const liveEntriesInScope = (
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  options: { withArchivedProjects?: boolean } = {},
) =>
  and(
    projectScope(ctx),
    isNull(diaryEntries.archivedAt),
    options.withArchivedProjects ? undefined : isNull(projects.archivedAt),
  )

/** "Latest first" for the feed (newest day, then the latest to arrive). */
export const feedOrder = [
  sql`${diaryEntries.entryOn} desc`,
  sql`${diaryEntries.receivedAt} desc`,
  sql`${diaryEntries.id} desc`,
]
