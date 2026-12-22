import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, diaryPhotos, files } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createCustomRole, createDiaryEntry, createIssue, createMember } from '@/test/factories'
import { diaryWorld, entryInput } from './diary.test-world'
import { updateDiaryEntry } from './diary-changes.service'

const HOUR = 3_600_000

describe('projects.diary.update', () => {
  it('lets the author correct an entry within 24 hours, audited before and after', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const { entry } = await w.halimaClient.projects.diary.create(
        entryInput(w.halima.user, w.vg.id),
      )
      const saved = await w.halimaClient.projects.diary.update({
        id: entry.id,
        expectedVersion: 1,
        workers: 44,
        areaId: w.area('Block C'),
        delay: { reason: 'materials', minutesLost: 240 },
      })
      expect(saved).toMatchObject({ version: 2, workers: 44, area: { name: 'Block C' } })
      const [event] = await tx
        .select({ before: auditEvents.before, after: auditEvents.after })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'projects.diary.updated'),
          ),
        )
      expect(event).toEqual({
        before: { siteArea: 'Site-wide', workers: 42, delay: 'None' },
        after: { siteArea: 'Block C', workers: 44, delay: 'Materials · half day' },
      })
    }))

  it('names who saved when the version is stale, and refuses anyone but the author', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const { entry } = await w.halimaClient.projects.diary.create(
        entryInput(w.halima.user, w.vg.id),
      )
      await w.halimaClient.projects.diary.update({ id: entry.id, expectedVersion: 1, workers: 40 })
      await expect(
        w.halimaClient.projects.diary.update({ id: entry.id, expectedVersion: 1, workers: 41 }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'stale', changedByName: 'Halima Yusuf' },
      })
      await expect(
        w.client.projects.diary.update({ id: entry.id, expectedVersion: 2, workers: 41 }),
      ).rejects.toMatchObject({
        code: 'FORBIDDEN',
        data: { reason: 'not_author' },
        message: 'Only Halima Yusuf can edit this entry.',
      })
    }))

  it('makes an entry read-only 24 hours after it reached Vento', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const old = new Date(Date.now() - 25 * HOUR)
      const entry = await createDiaryEntry(tx, w.org, w.vg, {
        author: w.halima.user,
        savedOnDeviceAt: old,
        receivedAt: old,
      })
      await expect(
        w.halimaClient.projects.diary.update({ id: entry.id, expectedVersion: 1, workers: 9 }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'edit_window' },
        message: 'This entry is over a day old. Add a new entry to correct it.',
      })
      // The service at the edge of the window: 23 hours after it arrived, it still saves.
      const ctx = await w.ctxOf(w.halima.user)
      const fresh = await createDiaryEntry(tx, w.org, w.vg, { author: w.halima.user })
      const later = new Date(fresh.receivedAt.getTime() + 23 * HOUR)
      expect(
        (await updateDiaryEntry(ctx, { id: fresh.id, expectedVersion: 1, workers: 7 }, later))
          .workers,
      ).toBe(7)
    }))

  it('answers a resend of the same values unchanged: no new version, no event', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const { entry } = await w.halimaClient.projects.diary.create(
        entryInput(w.halima.user, w.vg.id),
      )
      const same = await w.halimaClient.projects.diary.update({
        id: entry.id,
        expectedVersion: 1,
        workers: entry.workers,
        workDone: entry.workDone,
        areaId: null,
        delay: null,
      })
      expect(same.version).toBe(1)
      const events = await tx
        .select({ id: auditEvents.id })
        .from(auditEvents)
        .where(
          and(eq(auditEvents.targetId, entry.id), eq(auditEvents.action, 'projects.diary.updated')),
        )
      expect(events).toHaveLength(0)
    }))

  it('dates the update’s audit event at the time it was saved', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const ctx = await w.ctxOf(w.halima.user)
      const entry = await createDiaryEntry(tx, w.org, w.vg, { author: w.halima.user })
      const later = new Date(entry.receivedAt.getTime() + 2 * HOUR)
      await updateDiaryEntry(ctx, { id: entry.id, expectedVersion: 1, workers: 7 }, later)
      const [event] = await tx
        .select({ at: auditEvents.createdAt })
        .from(auditEvents)
        .where(
          and(eq(auditEvents.targetId, entry.id), eq(auditEvents.action, 'projects.diary.updated')),
        )
      expect(event?.at.toISOString()).toBe(later.toISOString())
    }))

  it('adds photos up to 10 in all, at free places', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const { entry } = await w.halimaClient.projects.diary.create(
        entryInput(w.halima.user, w.vg.id, { photos: await w.photos(w.halima.user, 8) }),
      )
      const more = (await w.photos(w.halima.user, 3)).map((p, i) => ({ ...p, position: 7 + i }))
      await expect(
        w.halimaClient.projects.diary.update({
          id: entry.id,
          expectedVersion: 1,
          addPhotos: more.slice(0, 1),
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'photo_position' } })
      const saved = await w.halimaClient.projects.diary.update({
        id: entry.id,
        expectedVersion: 1,
        addPhotos: more.slice(1),
      })
      expect(saved.photos.map((p) => p.position)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
      const extra = await w.photos(w.halima.user, 1)
      await expect(
        w.halimaClient.projects.diary.update({
          id: entry.id,
          expectedVersion: 2,
          addPhotos: extra,
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'too_many_photos' } })
    }))
})

describe('projects.diary.archive and restore', () => {
  it('lets the author archive within 24 hours, with Undo, and takes the entry and its issue out of lists', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const { entry } = await w.halimaClient.projects.diary.create(
        entryInput(w.halima.user, w.vg.id, {
          issue: { type: 'quality', description: 'Honeycombing' },
        }),
      )
      const archived = await w.halimaClient.projects.diary.archive({ id: entry.id })
      expect(archived.archivedAt).not.toBeNull()
      expect((await w.halimaClient.projects.diary.archive({ id: entry.id })).archivedAt).toBe(
        archived.archivedAt,
      )
      expect((await w.client.projects.diary.list({})).total).toBe(0)
      expect((await w.client.projects.issues.list({})).total).toBe(0)
      await w.halimaClient.projects.diary.restore({ id: entry.id })
      expect((await w.client.projects.issues.list({})).total).toBe(1)
      const events = await tx
        .select({ action: auditEvents.action })
        .from(auditEvents)
        .where(eq(auditEvents.targetId, entry.id))
        .orderBy(auditEvents.createdAt, auditEvents.id)
      expect(events.map((e) => e.action).filter((a) => /archived|restored/.test(a))).toEqual([
        'projects.diary.archived',
        'projects.diary.restored',
      ])
    }))

  it('needs Projects delete for someone else’s entry, or after 24 hours', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const role = await createCustomRole(tx, w.org, {
        permissions: { projects: ['view', 'create'] },
      })
      const engineer = await createMember(tx, w.org, {
        role: 'project_manager',
        roleId: role.id,
        name: 'Tunde Bakare',
      })
      const kunles = await createDiaryEntry(tx, w.org, w.vg, { author: w.kunle.user })
      await expect(
        w.as(engineer.user).projects.diary.archive({ id: kunles.id }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', data: { reason: 'not_author' } })
      const old = new Date(Date.now() - 25 * HOUR)
      const own = await createDiaryEntry(tx, w.org, w.vg, {
        author: engineer.user,
        savedOnDeviceAt: old,
        receivedAt: old,
      })
      await expect(
        w.as(engineer.user).projects.diary.archive({ id: own.id }),
      ).rejects.toMatchObject({
        code: 'FORBIDDEN',
        data: { reason: 'not_author' },
      })
      // Kunle has Projects delete: anyone's entry, any time.
      expect((await w.client.projects.diary.archive({ id: own.id })).archivedAt).not.toBeNull()
    }))
})

describe('projects.diary.hidePhoto and restorePhoto', () => {
  it('hides a photo with a reason, keeps the file, and restores it', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const { entry } = await w.halimaClient.projects.diary.create(
        entryInput(w.halima.user, w.vg.id, { photos: await w.photos(w.halima.user, 2) }),
      )
      const photoId = entry.photos[0]?.id ?? ''
      const hidden = await w.halimaClient.projects.diary.hidePhoto({
        photoId,
        reason: 'A worker’s face is visible',
      })
      expect(hidden.photos[0]).toMatchObject({
        hidden: { reason: 'A worker’s face is visible', byName: 'Halima Yusuf' },
        thumbUrl: null,
      })
      expect(hidden.photoCount).toBe(1)
      // Hidden, never deleted: the row and its kept file stay.
      const [row] = await tx
        .select({ attachedAt: files.attachedAt })
        .from(diaryPhotos)
        .innerJoin(files, eq(files.id, diaryPhotos.fileId))
        .where(eq(diaryPhotos.id, photoId))
      expect(row?.attachedAt).not.toBeNull()
      const restored = await w.halimaClient.projects.diary.restorePhoto({ photoId })
      expect(restored.photos[0]?.hidden).toBeNull()
      expect(restored.photoCount).toBe(2)
    }))

  it('shows an issue without its photo once the photo is hidden', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const entry = await createDiaryEntry(tx, w.org, w.vg, { photos: 1 })
      await createIssue(tx, w.org, entry, { photoId: entry.photos[0]?.id })
      const detail = await w.client.projects.diary.hidePhoto({
        photoId: entry.photos[0]?.id ?? '',
        reason: 'Face visible',
      })
      expect(detail.issue).toMatchObject({ type: 'safety', photoId: null })
    }))
})

describe('undoing someone else’s archive or hide', () => {
  async function engineerWorld(tx: Parameters<Parameters<typeof withRollback>[0]>[0]) {
    const w = await diaryWorld(tx)
    const role = await createCustomRole(tx, w.org, {
      permissions: { projects: ['view', 'create'] },
    })
    const engineer = await createMember(tx, w.org, {
      role: 'project_manager',
      roleId: role.id,
      name: 'Tunde Bakare',
    })
    const { entry } = await w
      .as(engineer.user)
      .projects.diary.create(
        entryInput(engineer.user, w.vg.id, { photos: await w.photos(engineer.user, 1) }),
      )
    return { w, tunde: w.as(engineer.user), entry, photoId: entry.photos[0]?.id ?? '' }
  }

  it('needs Projects delete to restore an entry someone else archived, even the author’s', () =>
    withRollback(async (tx) => {
      const { w, tunde, entry } = await engineerWorld(tx)
      await w.client.projects.diary.archive({ id: entry.id })
      expect((await tunde.projects.diary.get({ id: entry.id })).can.restore).toBe(false)
      await expect(tunde.projects.diary.restore({ id: entry.id })).rejects.toMatchObject({
        code: 'FORBIDDEN',
        data: { reason: 'not_author' },
      })
      // Kunle has Projects delete; and the author still undoes their own archive.
      await w.client.projects.diary.restore({ id: entry.id })
      await tunde.projects.diary.archive({ id: entry.id })
      expect((await tunde.projects.diary.get({ id: entry.id })).can.restore).toBe(true)
      expect((await tunde.projects.diary.restore({ id: entry.id })).archivedAt).toBeNull()
    }))

  it('needs Projects delete to restore a photo someone else hid, even on the author’s entry', () =>
    withRollback(async (tx) => {
      const { w, tunde, photoId } = await engineerWorld(tx)
      await w.client.projects.diary.hidePhoto({ photoId, reason: 'A face is visible' })
      await expect(tunde.projects.diary.restorePhoto({ photoId })).rejects.toMatchObject({
        code: 'FORBIDDEN',
        data: { reason: 'not_author' },
      })
      await w.client.projects.diary.restorePhoto({ photoId })
      await tunde.projects.diary.hidePhoto({ photoId, reason: 'Wrong site' })
      const back = await tunde.projects.diary.restorePhoto({ photoId })
      expect(back.photos[0]?.hidden).toBeNull()
    }))
})

describe('a hidden photo’s time and place', () => {
  it('leaves out the time and location of a hidden photo, and keeps them rounded to 4 places', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const [photo] = await w.photos(w.halima.user, 1)
      if (!photo) throw new Error('no photo')
      const { entry } = await w.halimaClient.projects.diary.create(
        entryInput(w.halima.user, w.vg.id, {
          photos: [
            {
              ...photo,
              takenAt: new Date().toISOString(),
              timeSource: 'photo',
              location: { lat: 6.469_849, lng: 3.585_249, accuracyM: 8 },
              locationSource: 'photo',
            },
          ],
        }),
      )
      expect(entry.photos[0]?.location).toEqual({ lat: 6.4698, lng: 3.5852, accuracyM: 8 })
      const hidden = await w.halimaClient.projects.diary.hidePhoto({
        photoId: entry.photos[0]?.id ?? '',
        reason: 'A face is visible',
      })
      expect(hidden.photos[0]).toMatchObject({ takenAt: null, timeSource: null, location: null })
    }))
})
