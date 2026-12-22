import { addDays, createDiaryEntryInput, lagosTodayIso } from '@vento/shared'
import { and, eq, inArray } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, diaryEntries, diaryPhotos, files, projectAreas } from '@/db/schema'
import { keptKey } from '@/storage'
import { countingDb } from '@/test/counting-db'
import { withRollback } from '@/test/db'
import {
  archiveEntityRow,
  createPhotoFiles,
  createProject,
  createReadyFile,
} from '@/test/factories'
import { diaryWorld, entryInput } from './diary.test-world'
import { createDiaryEntry } from './diary-create.service'
import { attachPhotos } from './diary-photos'

const DAY = 86_400_000

describe('projects.diary.create', () => {
  it('saves an entry with 3 photos, an issue and a location, and audits both', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const photos = await w.photos(w.halima.user, 3)
      const out = await w.halimaClient.projects.diary.create(
        entryInput(w.halima.user, w.vg.id, {
          areaId: w.area('Block C'),
          delay: { reason: 'materials', minutesLost: 480 },
          location: { lat: 6.4698, lng: 3.5852, accuracyM: 12, at: new Date().toISOString() },
          photos,
          issue: { type: 'safety', description: 'Scaffold missing toe boards', photoPosition: 1 },
        }),
      )
      expect(out.replayed).toBe(false)
      expect(out.entry).toMatchObject({
        project: { name: 'Victoria Gardens Phase 2' },
        area: { name: 'Block C' },
        author: { name: 'Halima Yusuf' },
        workers: 42,
        delay: { reason: 'materials', minutesLost: 480, note: null },
        location: { lat: 6.4698, lng: 3.5852, accuracyM: 12 },
        photoCount: 3,
        issue: { type: 'safety', status: 'open', photoId: out.entry.photos[1]?.id },
        can: { edit: true, archive: true, hidePhotos: true, restore: false },
      })
      expect(out.entry.thumbs).toHaveLength(3)
      const actions = await tx
        .select({ action: auditEvents.action, targetType: auditEvents.targetType })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            inArray(auditEvents.action, ['projects.diary.created', 'projects.issue.raised']),
          ),
        )
        .orderBy(auditEvents.createdAt, auditEvents.id)
      expect(actions).toEqual([
        { action: 'projects.diary.created', targetType: 'diary_entry' },
        { action: 'projects.issue.raised', targetType: 'project_issue' },
      ])
    }))

  it('returns the same entry for a retry with the same clientId: one row, one event, photos attached once', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const input = entryInput(w.halima.user, w.vg.id, { photos: await w.photos(w.halima.user, 2) })
      const first = await w.halimaClient.projects.diary.create(input)
      const again = await w.halimaClient.projects.diary.create(input)
      expect(again).toMatchObject({ replayed: true, entry: { id: first.entry.id } })
      const rows = await tx
        .select()
        .from(diaryEntries)
        .where(eq(diaryEntries.clientId, input.clientId))
      expect(rows).toHaveLength(1)
      const photoRows = await tx
        .select()
        .from(diaryPhotos)
        .where(eq(diaryPhotos.entryId, first.entry.id))
      expect(photoRows).toHaveLength(2)
      const created = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'projects.diary.created'),
          ),
        )
      expect(created).toHaveLength(1)
    }))

  it('refuses a clientId another person used, and an entry saved as someone else', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const input = entryInput(w.halima.user, w.vg.id)
      await w.halimaClient.projects.diary.create(input)
      await expect(
        w.client.projects.diary.create({ ...input, expectedUserId: w.kunle.user.id }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'client_id_taken' } })
      await expect(
        w.client.projects.diary.create(entryInput(w.halima.user, w.vg.id)),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'other_person' },
        message: 'This entry was saved by someone else on this phone.',
      })
    }))

  it('counts the date window from the phone’s save day, even after days in the outbox', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const ctx = await w.ctxOf(w.halima.user)
      const now = new Date()
      const today = lagosTodayIso(now)
      const save = (entryOn: string, savedOnDeviceAt = now) =>
        createDiaryEntry(
          ctx,
          createDiaryEntryInput.parse(
            entryInput(w.halima.user, w.vg.id, {
              entryOn,
              savedOnDeviceAt: savedOnDeviceAt.toISOString(),
              queued: savedOnDeviceAt < now,
            }),
          ),
          now,
        )
      expect((await save(addDays(today, -7))).entry.entryOn).toBe(addDays(today, -7))
      const nineDaysAgo = new Date(now.getTime() - 9 * DAY)
      const queued = await save(lagosTodayIso(nineDaysAgo), nineDaysAgo)
      expect(queued.entry.entryOn).toBe(lagosTodayIso(nineDaysAgo))
      // A phone two days ahead is clamped to now, so its "today" is refused.
      const ahead = new Date(now.getTime() + 2 * DAY)
      await expect(save(lagosTodayIso(ahead), ahead)).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'entry_date' },
        message: 'Pick today or a day in the last week.',
      })
    }))

  it('clamps a phone clock running ahead and flags the entry', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const ctx = await w.ctxOf(w.halima.user)
      const now = new Date()
      const ahead = new Date(now.getTime() + 30 * 60_000)
      const out = await createDiaryEntry(
        ctx,
        createDiaryEntryInput.parse(
          entryInput(w.halima.user, w.vg.id, {
            entryOn: lagosTodayIso(now),
            savedOnDeviceAt: ahead.toISOString(),
          }),
        ),
        now,
      )
      expect(out.entry.savedOnDeviceAt).toBe(now.toISOString())
      expect(out.entry.deviceClockAdjusted).toBe(true)
    }))

  it('takes the server’s time for an unqueued save more than 10 minutes behind, and flags it', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const ctx = await w.ctxOf(w.halima.user)
      const now = new Date()
      const fiveDaysAgo = new Date(now.getTime() - 5 * DAY)
      const input = entryInput(w.halima.user, w.vg.id, {
        entryOn: lagosTodayIso(fiveDaysAgo),
        savedOnDeviceAt: fiveDaysAgo.toISOString(),
        queued: false,
      })
      const out = await createDiaryEntry(ctx, createDiaryEntryInput.parse(input), now)
      expect(out.entry).toMatchObject({
        savedOnDeviceAt: now.toISOString(),
        deviceClockAdjusted: true,
      })
    }))

  it('refuses an entry that waited on the phone for over 30 days', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const ctx = await w.ctxOf(w.halima.user)
      const saved = new Date(Date.now() - 29 * DAY)
      // Parsed today (29 days: fine), arriving two days later (31 days: refused).
      const input = createDiaryEntryInput.parse(
        entryInput(w.halima.user, w.vg.id, {
          entryOn: lagosTodayIso(saved),
          savedOnDeviceAt: saved.toISOString(),
          queued: true,
        }),
      )
      await expect(
        createDiaryEntry(ctx, input, new Date(Date.now() + 2 * DAY)),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'waited_too_long' },
        message: "This entry waited on the phone for over 30 days. Add it again with today's date.",
      })
      const old = new Date(Date.now() - 31 * DAY)
      await expect(
        w.halimaClient.projects.diary.create(
          entryInput(w.halima.user, w.vg.id, {
            entryOn: lagosTodayIso(old),
            savedOnDeviceAt: old.toISOString(),
            queued: true,
          }),
        ),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    }))

  it('records in the audit how long an entry waited on the phone, when over 24 hours', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const ctx = await w.ctxOf(w.halima.user)
      const now = new Date()
      const save = (hoursAgo: number) => {
        const saved = new Date(now.getTime() - hoursAgo * 3_600_000)
        return createDiaryEntry(
          ctx,
          createDiaryEntryInput.parse(
            entryInput(w.halima.user, w.vg.id, {
              entryOn: lagosTodayIso(saved),
              savedOnDeviceAt: saved.toISOString(),
              queued: true,
            }),
          ),
          now,
        )
      }
      const long = await save(50)
      const short = await save(3)
      const metadataOf = async (id: string) => {
        const [e] = await tx
          .select({ metadata: auditEvents.metadata })
          .from(auditEvents)
          .where(
            and(eq(auditEvents.targetId, id), eq(auditEvents.action, 'projects.diary.created')),
          )
        return e?.metadata as Record<string, unknown> | undefined
      }
      expect(await metadataOf(long.entry.id)).toMatchObject({ waitedHours: 50 })
      expect(await metadataOf(short.entry.id)).not.toHaveProperty('waitedHours')
    }))

  it('stores the location to 4 decimal places and audits only that one was recorded', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const out = await w.halimaClient.projects.diary.create(
        entryInput(w.halima.user, w.vg.id, {
          location: { lat: 6.469_849, lng: 3.585_251, accuracyM: 9, at: new Date().toISOString() },
        }),
      )
      expect(out.entry.location).toMatchObject({ lat: 6.4698, lng: 3.5853 })
      const [row] = await tx
        .select({ lat: diaryEntries.latitude, lng: diaryEntries.longitude })
        .from(diaryEntries)
        .where(eq(diaryEntries.id, out.entry.id))
      expect(row).toEqual({ lat: '6.4698', lng: '3.5853' })
      const [event] = await tx
        .select({ after: auditEvents.after })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.targetId, out.entry.id),
            eq(auditEvents.action, 'projects.diary.created'),
          ),
        )
      expect(event?.after).toMatchObject({ locationRecorded: 'Yes' })
      expect(JSON.stringify(event?.after)).not.toContain('6.4')
    }))

  it('accepts an archived area and refuses another project’s area as not found', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      await tx
        .update(projectAreas)
        .set({ archivedAt: new Date() })
        .where(eq(projectAreas.id, w.area('Block A')))
      const kept = await w.client.projects.diary.create(
        entryInput(w.kunle.user, w.vg.id, { areaId: w.area('Block A') }),
      )
      expect(kept.entry.area?.name).toBe('Block A')
      const other = await createProject(tx, w.org, { entityId: w.victoria.id, name: 'VG Phase 3' })
      await expect(
        w.client.projects.diary.create(
          entryInput(w.kunle.user, other.id, { areaId: w.area('Block B') }),
        ),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('refuses an archived project or company', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const archived = await createProject(tx, w.org, {
        entityId: w.victoria.id,
        name: 'Archived estate',
        archived: true,
      })
      await expect(
        w.client.projects.diary.create(entryInput(w.kunle.user, archived.id)),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'project_archived' } })
      const lekkiProject = await createProject(tx, w.org, { entityId: w.lekki.id, name: 'Lekki' })
      await archiveEntityRow(tx, w.lekki)
      await expect(
        w.client.projects.diary.create(entryInput(w.kunle.user, lekkiProject.id)),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'entity_archived' } })
    }))

  it('names every file it can’t use: another purpose, another uploader, swept, or no thumbnail', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const evidence = await w.evidence(w.kunle.user)
      const halimas = await createPhotoFiles(tx, w.org, {
        uploadedBy: w.halima.user,
        storage: w.storage,
      })
      const mine = await createPhotoFiles(tx, w.org, {
        uploadedBy: w.kunle.user,
        storage: w.storage,
      })
      const swept = await createReadyFile(tx, w.org, {
        uploadedBy: w.kunle.user,
        purpose: 'site_photo',
      })
      const photo = (position: number, fileId: string, thumbFileId: string) => ({
        position,
        fileId,
        thumbFileId,
        takenAt: null,
        timeSource: null,
        location: null,
        locationSource: 'none' as const,
      })
      const missingThumb = '01900000-0000-7000-8000-00000000beef'
      await expect(
        w.client.projects.diary.create(
          entryInput(w.kunle.user, w.vg.id, {
            photos: [
              photo(0, evidence, mine.thumbFileId),
              photo(1, halimas.fileId, halimas.thumbFileId),
              photo(2, swept.id, missingThumb),
              photo(3, mine.fileId, missingThumb.replace('beef', 'cafe')),
            ],
          }),
        ),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: {
          reason: 'file_unavailable',
          fileIds: [
            evidence,
            halimas.fileId,
            halimas.thumbFileId,
            swept.id,
            missingThumb,
            missingThumb.replace('beef', 'cafe'),
          ],
        },
      })
      const [attached] = await tx.select().from(files).where(eq(files.id, mine.fileId))
      expect(attached?.attachedAt).toBeNull()
    }))

  it('refuses Other without a note and an 11th photo, with the spec’s words', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      await expect(
        w.client.projects.diary.create(
          entryInput(w.kunle.user, w.vg.id, { delay: { reason: 'other', minutesLost: 60 } }),
        ),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      const photos = await w.photos(w.kunle.user, 10)
      const eleventh = { ...(photos[0] as (typeof photos)[number]), position: 9 }
      await expect(
        w.client.projects.diary.create(
          entryInput(w.kunle.user, w.vg.id, { photos: [...photos, eleventh] }),
        ),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      expect(
        createDiaryEntryInput
          .safeParse(entryInput(w.kunle.user, w.vg.id, { photos: [...photos, eleventh] }))
          .error?.issues.map((i) => i.message),
      ).toContain('Add up to 10 photos to one entry.')
    }))
})

describe('attaching photos', () => {
  it('attaches in one statement and names exactly the files it couldn’t take', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const ctx = await w.ctxOf(w.halima.user)
      const free = await createPhotoFiles(tx, w.org, { uploadedBy: w.halima.user })
      const counting = countingDb(tx)
      await attachPhotos(counting.db, ctx, [free])
      expect(counting.calls).toEqual(['update'])
      const rows = await tx
        .select({ objectKey: files.objectKey, attachedAt: files.attachedAt })
        .from(files)
        .where(inArray(files.id, [free.fileId, free.thumbFileId]))
      expect(rows.map((r) => r.objectKey).sort()).toEqual(
        [free.fileId, free.thumbFileId].map((id) => keptKey(w.org.id, id)).sort(),
      )
      expect(rows.every((r) => r.attachedAt !== null)).toBe(true)
      // `free` is held now; a new pair beside it is fine, and only `free`'s ids are named.
      const fresh = await createPhotoFiles(tx, w.org, { uploadedBy: w.halima.user })
      await expect(attachPhotos(tx, ctx, [fresh, free])).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'file_unavailable', fileIds: [free.fileId, free.thumbFileId] },
      })
    }))
})
