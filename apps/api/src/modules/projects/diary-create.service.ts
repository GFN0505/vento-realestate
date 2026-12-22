import {
  type CreateDiaryEntryOutput,
  clampDeviceClock,
  type createDiaryEntryInput,
  DELAY_NOTE_MESSAGE,
  ENTRY_DATE_MESSAGE,
  isEntryDateAllowed,
  longWaitHours,
  MAX_DIARY_PHOTOS,
  roundCoordinate,
  TOO_MANY_PHOTOS_MESSAGE,
  WAITED_TOO_LONG_MESSAGE,
  waitedTooLong,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { diaryEntries, diaryPhotos, projectAreas, projectIssues } from '@/db/schema'
import { badRequest, conflict, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { entryMetadata, entryTarget, loadEntry, lockProject } from './diary-access'
import { attachPhotos, isFileUnavailable, keepPhotos } from './diary-photos'
import { diaryDetail } from './diary-read'
import { diaryAuditValues, issueTarget } from './diary-words'
import { assertWritable, loadProject } from './project-access'

// Adding a diary entry (plan §5), idempotent on the phone-made `clientId` (decision 0031): the
// outbox may send the same entry many times, and it is stored once. Photos were uploaded first;
// the entry, its photos and its issue are saved in one transaction.

type Input = z.output<typeof createDiaryEntryInput>

const otherPerson = () =>
  conflict('other_person', 'This entry was saved by someone else on this phone.')

/** The stored entry for this phone-made id, or null. */
async function findByClientId(db: DbOrTx, ctx: ServiceContext, clientId: string) {
  const [row] = await db
    .select({ id: diaryEntries.id, authorUserId: diaryEntries.authorUserId })
    .from(diaryEntries)
    .where(
      and(eq(diaryEntries.organizationId, ctx.organizationId), eq(diaryEntries.clientId, clientId)),
    )
  return row ?? null
}

/** The same author gets the stored entry back; anyone else can't reuse its id. */
async function replay(
  db: DbOrTx,
  ctx: ServiceContext,
  stored: { id: string; authorUserId: string },
  now: Date,
): Promise<CreateDiaryEntryOutput> {
  if (stored.authorUserId !== ctx.user.id) {
    throw conflict('client_id_taken', 'This entry was already saved by someone else.')
  }
  return { entry: await diaryDetail(db, ctx, stored.id, now), replayed: true }
}

/** The rules zod checks again with the server's clock and the stored rows. */
function checkInput(input: Input, savedOnDeviceAt: Date, now: Date): void {
  if (waitedTooLong(savedOnDeviceAt, now)) {
    throw badRequest('waited_too_long', WAITED_TOO_LONG_MESSAGE)
  }
  if (!isEntryDateAllowed(input.entryOn, savedOnDeviceAt)) {
    throw badRequest('entry_date', ENTRY_DATE_MESSAGE)
  }
  if (input.delay?.reason === 'other' && !input.delay.note) {
    throw badRequest('delay_note', DELAY_NOTE_MESSAGE)
  }
  if (input.photos.length > MAX_DIARY_PHOTOS) {
    throw badRequest('too_many_photos', TOO_MANY_PHOTOS_MESSAGE)
  }
  const position = input.issue?.photoPosition
  if (position !== undefined && position !== null) {
    if (!input.photos.some((p) => p.position === position)) {
      throw badRequest('photo_position', 'Pick one of this entry’s photos for the issue.')
    }
  }
}

/** An area of this project (archived ones too: an offline phone may still offer one). */
async function assertAreaOfProject(
  db: DbOrTx,
  ctx: ServiceContext,
  projectId: string,
  areaId: string | null,
): Promise<void> {
  if (!areaId) return
  const [area] = await db
    .select({ id: projectAreas.id })
    .from(projectAreas)
    .where(
      and(
        eq(projectAreas.organizationId, ctx.organizationId),
        eq(projectAreas.projectId, projectId),
        eq(projectAreas.id, areaId),
      ),
    )
  if (!area) throw notFound()
}

/** Inserts the photos (by position) and returns their ids by position. */
export async function insertPhotos(
  tx: DbOrTx,
  ctx: ServiceContext,
  entryId: string,
  photos: Input['photos'],
): Promise<Map<number, string>> {
  if (photos.length === 0) return new Map()
  const rows = await tx
    .insert(diaryPhotos)
    .values(
      photos.map((p) => ({
        organizationId: ctx.organizationId,
        entryId,
        position: p.position,
        fileId: p.fileId,
        thumbFileId: p.thumbFileId,
        takenAt: p.takenAt ? new Date(p.takenAt) : null,
        timeSource: p.timeSource,
        latitude: p.location ? roundCoordinate(p.location.lat) : null,
        longitude: p.location ? roundCoordinate(p.location.lng) : null,
        accuracyM: p.location?.accuracyM ?? null,
        locationSource: p.locationSource,
      })),
    )
    .returning({ id: diaryPhotos.id, position: diaryPhotos.position })
  return new Map(rows.map((r) => [r.position, r.id]))
}

/**
 * Copies the photos to `kept/`. A concurrent save of the same entry that committed in between
 * has attached them already, so they read as unavailable: answer as that save did then.
 */
async function keepOrReplay(
  ctx: ServiceContext,
  input: Input,
  now: Date,
): Promise<CreateDiaryEntryOutput | null> {
  try {
    await keepPhotos(ctx, input.photos)
    return null
  } catch (e) {
    if (!isFileUnavailable(e)) throw e
    const stored = await findByClientId(ctx.db, ctx, input.clientId)
    if (stored) return replay(ctx.db, ctx, stored, now)
    throw e
  }
}

/**
 * Saves an entry the phone made. `now` is when it reached Vento (the seed and tests move it):
 * the phone's clock is clamped against it (ahead, or behind on a save that didn't queue), an
 * entry that waited over 30 days is refused, and the date window counts from the save day.
 */
export async function createDiaryEntry(
  ctx: ServiceContext,
  input: Input,
  now: Date = new Date(),
): Promise<CreateDiaryEntryOutput> {
  if (input.expectedUserId !== ctx.user.id) throw otherPerson()
  const clock = clampDeviceClock(new Date(input.savedOnDeviceAt), now, input.queued)
  // A retry of a saved entry answers before anything else: its files are attached already.
  const stored = await findByClientId(ctx.db, ctx, input.clientId)
  if (stored) return replay(ctx.db, ctx, stored, now)
  // Scope first (NOT_FOUND), so nothing is copied for a project the caller can't see.
  await loadProject(ctx.db, ctx, input.projectId)
  checkInput(input, clock.savedOnDeviceAt, now)
  const raced = await keepOrReplay(ctx, input, now)
  if (raced) return raced
  const waitedHours = longWaitHours(clock.savedOnDeviceAt, now)
  return ctx.db.transaction(async (tx) => {
    // Locked, then read: an archive of the project or its company that won is seen.
    await lockProject(tx, ctx, input.projectId)
    const project = await loadProject(tx, ctx, input.projectId)
    assertWritable(project)
    await assertAreaOfProject(tx, ctx, project.id, input.areaId)
    const [inserted] = await tx
      .insert(diaryEntries)
      .values({
        organizationId: ctx.organizationId,
        projectId: project.id,
        areaId: input.areaId,
        clientId: input.clientId,
        authorUserId: ctx.user.id,
        entryOn: input.entryOn,
        workDone: input.workDone,
        phraseKeys: input.phraseKeys,
        workers: input.workers,
        delayReason: input.delay?.reason ?? null,
        minutesLost: input.delay?.minutesLost ?? null,
        delayNote: input.delay?.note ?? null,
        latitude: input.location ? roundCoordinate(input.location.lat) : null,
        longitude: input.location ? roundCoordinate(input.location.lng) : null,
        locationAccuracyM: input.location?.accuracyM ?? null,
        locatedAt: input.location ? new Date(input.location.at) : null,
        savedOnDeviceAt: clock.savedOnDeviceAt,
        receivedAt: now,
        queued: input.queued,
        deviceClockAdjusted: clock.adjusted,
      })
      .onConflictDoNothing({ target: [diaryEntries.organizationId, diaryEntries.clientId] })
      .returning({ id: diaryEntries.id })
    if (!inserted) {
      // A concurrent save of the same entry won: answer as it did.
      const winner = await findByClientId(tx, ctx, input.clientId)
      if (!winner) throw new Error('diary entry conflict without a stored entry')
      return replay(tx, ctx, winner, now)
    }
    await attachPhotos(tx, ctx, input.photos)
    const photoIds = await insertPhotos(tx, ctx, inserted.id, input.photos)
    const entry = await loadEntry(tx, ctx, inserted.id)
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'projects.diary.created',
      actor: actorOf(ctx),
      target: entryTarget(entry),
      after: await diaryAuditValues(tx, ctx, inserted.id),
      metadata: {
        ...entryMetadata(entry),
        queued: input.queued,
        photoCount: input.photos.length,
        deviceClockAdjusted: clock.adjusted,
        // Over 24 hours on the phone: the gap is part of the record (backdating review).
        ...(waitedHours !== null && { waitedHours }),
      },
      at: now,
    })
    if (input.issue) {
      const position = input.issue.photoPosition
      const [issue] = await tx
        .insert(projectIssues)
        .values({
          organizationId: ctx.organizationId,
          projectId: project.id,
          entryId: inserted.id,
          photoId:
            position === undefined || position === null ? null : (photoIds.get(position) ?? null),
          type: input.issue.type,
          description: input.issue.description,
          raisedByUserId: ctx.user.id,
          raisedAt: now,
        })
        .returning({ id: projectIssues.id })
      if (!issue) throw new Error('issue insert returned nothing')
      await recordAudit(tx, {
        organizationId: ctx.organizationId,
        action: 'projects.issue.raised',
        actor: actorOf(ctx),
        target: issueTarget({
          id: issue.id,
          type: input.issue.type,
          projectName: entry.projectName,
        }),
        after: { type: input.issue.type, description: input.issue.description },
        metadata: { ...entryMetadata(entry), entryId: inserted.id, issueType: input.issue.type },
        at: now,
      })
    }
    return { entry: await diaryDetail(tx, ctx, inserted.id, now), replayed: false }
  })
}
