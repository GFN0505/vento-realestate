import {
  DELAY_NOTE_MESSAGE,
  type DiaryDelayReason,
  type DiaryDetail,
  EDIT_WINDOW_MESSAGE,
  ENTRY_DATE_MESSAGE,
  type hideDiaryPhotoInput,
  isEntryDateAllowed,
  MAX_DIARY_PHOTOS,
  TOO_MANY_PHOTOS_MESSAGE,
  type updateDiaryEntryInput,
} from '@vento/shared'
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { diaryEntries, diaryPhotos, projectAreas } from '@/db/schema'
import { badRequest, conflict, forbidden, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import {
  assertEntryActive,
  assertMayChangeEntry,
  type EntryRecord,
  entryMetadata,
  entryReadOnly,
  entryTarget,
  isAuthorInWindow,
  loadEntry,
} from './diary-access'
import { insertPhotos } from './diary-create.service'
import { attachPhotos, keepPhotos } from './diary-photos'
import { diaryDetail } from './diary-read'
import { changedOnly, diaryAuditValues } from './diary-words'

// Changing a diary entry (plan §2): the author's corrections within 24 hours of it reaching
// Vento, archive and restore (Undo), and hiding a photo with a reason (NDPA, decision 0032).
// Each runs under the project's lock and the entry's, and is audited before and after.

type UpdateInput = z.output<typeof updateDiaryEntryInput>

const entryWhere = (ctx: ServiceContext, id: string) =>
  and(eq(diaryEntries.organizationId, ctx.organizationId), eq(diaryEntries.id, id))

/** Only the author edits, and only for 24 hours (then a correction is a new entry). */
function assertAuthorCanEdit(ctx: ServiceContext, e: EntryRecord, now: Date): void {
  if (e.authorUserId !== ctx.user.id) {
    throw forbidden('not_author', `Only ${e.authorName} can edit this entry.`)
  }
  if (!isAuthorInWindow(ctx, e, now)) throw conflict('edit_window', EDIT_WINDOW_MESSAGE)
}

function assertFreshEntry(e: EntryRecord, expectedVersion: number): void {
  if (e.version === expectedVersion) return
  // Only the author edits, so the change a moment ago was theirs (on another phone or tab).
  throw conflict(
    'stale',
    `${e.authorName} changed this entry a moment ago. Check the latest, then save again.`,
    { changedByName: e.authorName },
  )
}

async function assertArea(tx: DbOrTx, ctx: ServiceContext, e: EntryRecord, areaId: string | null) {
  if (!areaId) return
  const [area] = await tx
    .select({ id: projectAreas.id })
    .from(projectAreas)
    .where(
      and(
        eq(projectAreas.organizationId, ctx.organizationId),
        eq(projectAreas.projectId, e.projectId),
        eq(projectAreas.id, areaId),
      ),
    )
  if (!area) throw notFound()
}

/** New photos take free positions; the entry keeps at most 10 (hidden ones count: they stay). */
async function checkNewPhotos(
  tx: DbOrTx,
  ctx: ServiceContext,
  e: EntryRecord,
  photos: NonNullable<UpdateInput['addPhotos']>,
): Promise<void> {
  if (photos.length === 0) return
  const held = await tx
    .select({ position: diaryPhotos.position })
    .from(diaryPhotos)
    .where(and(eq(diaryPhotos.organizationId, ctx.organizationId), eq(diaryPhotos.entryId, e.id)))
  if (held.length + photos.length > MAX_DIARY_PHOTOS) {
    throw badRequest('too_many_photos', TOO_MANY_PHOTOS_MESSAGE)
  }
  const taken = new Set(held.map((p) => p.position))
  if (photos.some((p) => taken.has(p.position))) {
    throw badRequest('photo_position', 'That photo place is taken. Add the photo again.')
  }
}

type StoredFields = {
  areaId: string | null
  entryOn: string
  workDone: string
  phraseKeys: string[]
  workers: number
  delayReason: DiaryDelayReason | null
  minutesLost: number | null
  delayNote: string | null
}

/** The editable columns as stored, to tell a real change from a resend of the same values. */
async function storedFields(tx: DbOrTx, ctx: ServiceContext, id: string): Promise<StoredFields> {
  const [row] = await tx
    .select({
      areaId: diaryEntries.areaId,
      entryOn: diaryEntries.entryOn,
      workDone: diaryEntries.workDone,
      phraseKeys: diaryEntries.phraseKeys,
      workers: diaryEntries.workers,
      delayReason: diaryEntries.delayReason,
      minutesLost: diaryEntries.minutesLost,
      delayNote: diaryEntries.delayNote,
    })
    .from(diaryEntries)
    .where(entryWhere(ctx, id))
  if (!row) throw notFound()
  return row
}

/** The columns this update would set to a different value; empty when nothing changes. */
export function entryPatch(stored: StoredFields, input: UpdateInput): Partial<StoredFields> {
  const next: Partial<StoredFields> = {
    ...(input.areaId !== undefined && { areaId: input.areaId }),
    ...(input.entryOn !== undefined && { entryOn: input.entryOn }),
    ...(input.workDone !== undefined && { workDone: input.workDone }),
    ...(input.phraseKeys !== undefined && { phraseKeys: input.phraseKeys }),
    ...(input.workers !== undefined && { workers: input.workers }),
    ...(input.delay !== undefined && {
      delayReason: input.delay?.reason ?? null,
      minutesLost: input.delay?.minutesLost ?? null,
      delayNote: input.delay?.note ?? null,
    }),
  }
  const patch: Partial<StoredFields> = {}
  for (const [key, value] of Object.entries(next) as [keyof StoredFields, unknown][]) {
    if (JSON.stringify(value) !== JSON.stringify(stored[key])) {
      Object.assign(patch, { [key]: value })
    }
  }
  return patch
}

/** The author's correction within 24 hours: only the fields sent change. */
export async function updateDiaryEntry(
  ctx: ServiceContext,
  input: UpdateInput,
  now: Date = new Date(),
): Promise<DiaryDetail> {
  // Scope and the author first, so nothing is copied for an entry the caller can't edit.
  const peek = await loadEntry(ctx.db, ctx, input.id)
  assertAuthorCanEdit(ctx, peek, now)
  const added = input.addPhotos ?? []
  await keepPhotos(ctx, added)
  return ctx.db.transaction(async (tx) => {
    const e = await loadEntry(tx, ctx, input.id, { lock: true })
    entryReadOnly(e)
    assertEntryActive(e)
    assertAuthorCanEdit(ctx, e, now)
    assertFreshEntry(e, input.expectedVersion)
    if (input.entryOn !== undefined && !isEntryDateAllowed(input.entryOn, e.savedOnDeviceAt)) {
      throw badRequest('entry_date', ENTRY_DATE_MESSAGE)
    }
    if (input.areaId !== undefined) await assertArea(tx, ctx, e, input.areaId)
    if (input.delay?.reason === 'other' && !input.delay.note) {
      throw badRequest('delay_note', DELAY_NOTE_MESSAGE)
    }
    await checkNewPhotos(tx, ctx, e, added)
    const patch = entryPatch(await storedFields(tx, ctx, e.id), input)
    // Nothing new (a resend of the same values): no version, no event.
    if (Object.keys(patch).length === 0 && added.length === 0) {
      return diaryDetail(tx, ctx, e.id, now)
    }
    const before = await diaryAuditValues(tx, ctx, e.id)
    await tx
      .update(diaryEntries)
      .set({ ...patch, version: sql`${diaryEntries.version} + 1` })
      .where(entryWhere(ctx, e.id))
    if (added.length) {
      await attachPhotos(tx, ctx, added)
      await insertPhotos(tx, ctx, e.id, added)
    }
    const after = await diaryAuditValues(tx, ctx, e.id)
    const changes = changedOnly(before, after)
    const fresh = await loadEntry(tx, ctx, e.id)
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'projects.diary.updated',
      actor: actorOf(ctx),
      target: entryTarget(fresh),
      before: changes.before,
      after: changes.after,
      metadata: { ...entryMetadata(fresh), addedPhotos: added.length, version: e.version + 1 },
      at: now,
    })
    return diaryDetail(tx, ctx, e.id, now)
  })
}

/** Archive (twice answers it as it is, for Undo). The author within 24 hours, or Projects delete. */
export async function archiveDiaryEntry(
  ctx: ServiceContext,
  id: string,
  now: Date = new Date(),
): Promise<DiaryDetail> {
  return setArchived(ctx, id, true, now)
}

export async function restoreDiaryEntry(
  ctx: ServiceContext,
  id: string,
  now: Date = new Date(),
): Promise<DiaryDetail> {
  return setArchived(ctx, id, false, now)
}

async function setArchived(
  ctx: ServiceContext,
  id: string,
  archive: boolean,
  now: Date,
): Promise<DiaryDetail> {
  return ctx.db.transaction(async (tx) => {
    const e = await loadEntry(tx, ctx, id, { lock: true })
    entryReadOnly(e)
    await assertMayChangeEntry(
      { ...ctx, db: tx },
      e,
      now,
      archive ? "archive other people's diary entries" : 'restore entries other people archived',
      archive ? null : e.archivedByUserId,
    )
    const [row] = await tx
      .update(diaryEntries)
      .set(
        archive
          ? { archivedAt: now, archivedByUserId: ctx.user.id }
          : { archivedAt: null, archivedByUserId: null },
      )
      .where(
        and(
          entryWhere(ctx, id),
          archive ? isNull(diaryEntries.archivedAt) : isNotNull(diaryEntries.archivedAt),
        ),
      )
      .returning({ id: diaryEntries.id })
    if (row) {
      await recordAudit(tx, {
        organizationId: ctx.organizationId,
        action: archive ? 'projects.diary.archived' : 'projects.diary.restored',
        actor: actorOf(ctx),
        target: entryTarget(e),
        metadata: entryMetadata(e),
      })
    }
    return diaryDetail(tx, ctx, id, now)
  })
}

/** A photo of an entry in scope, with its entry locked; NOT_FOUND outside scope. */
async function loadPhotoEntry(tx: DbOrTx, ctx: ServiceContext, photoId: string) {
  const [photo] = await tx
    .select({
      id: diaryPhotos.id,
      entryId: diaryPhotos.entryId,
      position: diaryPhotos.position,
      hiddenAt: diaryPhotos.hiddenAt,
      hiddenByUserId: diaryPhotos.hiddenByUserId,
    })
    .from(diaryPhotos)
    .where(and(eq(diaryPhotos.organizationId, ctx.organizationId), eq(diaryPhotos.id, photoId)))
  if (!photo) throw notFound()
  const entry = await loadEntry(tx, ctx, photo.entryId, { lock: true })
  return { photo, entry }
}

/**
 * Hide a photo with a reason (restricts processing under the NDPA): nobody gets a link to it
 * again until it's restored. The file stays under kept/ (decision 0025). Twice is a no-op.
 */
export async function hideDiaryPhoto(
  ctx: ServiceContext,
  input: z.output<typeof hideDiaryPhotoInput>,
  now: Date = new Date(),
): Promise<DiaryDetail> {
  return setPhotoHidden(ctx, input.photoId, input.reason, now)
}

export async function restoreDiaryPhoto(
  ctx: ServiceContext,
  photoId: string,
  now: Date = new Date(),
): Promise<DiaryDetail> {
  return setPhotoHidden(ctx, photoId, null, now)
}

async function setPhotoHidden(
  ctx: ServiceContext,
  photoId: string,
  reason: string | null,
  now: Date,
): Promise<DiaryDetail> {
  return ctx.db.transaction(async (tx) => {
    const { photo, entry } = await loadPhotoEntry(tx, ctx, photoId)
    entryReadOnly(entry)
    await assertMayChangeEntry(
      { ...ctx, db: tx },
      entry,
      now,
      reason ? "hide photos on other people's diary entries" : 'restore photos other people hid',
      reason ? null : photo.hiddenByUserId,
    )
    const hide = reason !== null
    const [row] = await tx
      .update(diaryPhotos)
      .set(
        hide
          ? { hiddenAt: now, hiddenByUserId: ctx.user.id, hiddenReason: reason }
          : { hiddenAt: null, hiddenByUserId: null, hiddenReason: null },
      )
      .where(
        and(
          eq(diaryPhotos.organizationId, ctx.organizationId),
          eq(diaryPhotos.id, photo.id),
          hide ? isNull(diaryPhotos.hiddenAt) : isNotNull(diaryPhotos.hiddenAt),
        ),
      )
      .returning({ id: diaryPhotos.id })
    if (row) {
      await recordAudit(tx, {
        organizationId: ctx.organizationId,
        action: hide ? 'projects.diary.photo_hidden' : 'projects.diary.photo_restored',
        actor: actorOf(ctx),
        target: entryTarget(entry),
        metadata: {
          ...entryMetadata(entry),
          photoId: photo.id,
          position: photo.position,
          ...(reason ? { reason } : {}),
        },
      })
    }
    return diaryDetail(tx, ctx, entry.id, now)
  })
}
