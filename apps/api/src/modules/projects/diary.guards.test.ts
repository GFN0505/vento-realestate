import { lagosTodayIso } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { diaryEntries, diaryPhotos, projectIssues, projects } from '@/db/schema'
import { type GuardName, isGuardViolation } from '@/lib/errors'
import { truncateGuardedTables, withRollback } from '@/test/db'
import {
  archiveEntityRow,
  createDiaryEntry,
  createEntity,
  createIssue,
  createMember,
  createOrganization,
  createProject,
  createReadyFile,
} from '@/test/factories'

// The 0033 triggers: the site diary is evidence, kept even against a write that skips the
// services.

const attempt = (tx: DbOrTx, run: (inner: DbOrTx) => Promise<unknown>) =>
  tx.transaction(async (inner) => void (await run(inner))).catch((e: unknown) => e)

async function refused(tx: DbOrTx, guard: GuardName, run: (inner: DbOrTx) => Promise<unknown>) {
  expect(isGuardViolation(await attempt(tx, run), guard), guard).toBe(true)
}

async function setup(tx: DbOrTx) {
  const org = await createOrganization(tx)
  const entity = await createEntity(tx, org)
  const project = await createProject(tx, org, { entityId: entity.id, status: 'in_construction' })
  const entry = await createDiaryEntry(tx, org, project, { photos: 1 })
  const photo = entry.photos[0]
  if (!photo) throw new Error('no photo')
  const issue = await createIssue(tx, org, entry, { photoId: photo.id })
  return { org, entity, project, entry, photo, issue }
}

describe('site diary guards', () => {
  it('never deletes an entry, a photo or an issue', () =>
    withRollback(async (tx) => {
      const { entry, photo, issue } = await setup(tx)
      await refused(tx, 'diary_never_deleted', (i) =>
        i.delete(projectIssues).where(eq(projectIssues.id, issue.id)),
      )
      await refused(tx, 'diary_never_deleted', (i) =>
        i.delete(diaryPhotos).where(eq(diaryPhotos.id, photo.id)),
      )
      await refused(tx, 'diary_never_deleted', (i) =>
        i.delete(diaryEntries).where(eq(diaryEntries.id, entry.id)),
      )
    }))

  it('keeps who wrote an entry, on which phone id, and when', () =>
    withRollback(async (tx) => {
      const { org, entry } = await setup(tx)
      const other = await createMember(tx, org, { role: 'project_manager' })
      const e = eq(diaryEntries.id, entry.id)
      for (const set of [
        { authorUserId: other.user.id },
        { clientId: crypto.randomUUID() },
        { receivedAt: new Date(Date.now() + 1000) },
        { queued: true },
      ]) {
        await refused(tx, 'diary_entries_immutable', (i) =>
          i.update(diaryEntries).set(set).where(e),
        )
      }
    }))

  it('locks the content 24 hours after arrival, but not the archive', () =>
    withRollback(async (tx) => {
      const { org, project } = await setup(tx)
      const old = new Date(Date.now() - 25 * 3_600_000)
      const entry = await createDiaryEntry(tx, org, project, { receivedAt: old })
      const e = eq(diaryEntries.id, entry.id)
      await refused(tx, 'diary_entries_content_window', (i) =>
        i.update(diaryEntries).set({ workers: 99 }).where(e),
      )
      await tx
        .update(diaryEntries)
        .set({ archivedAt: new Date(), archivedByUserId: org.owner.id })
        .where(e)
      const fresh = await createDiaryEntry(tx, org, project)
      await tx.update(diaryEntries).set({ workers: 12 }).where(eq(diaryEntries.id, fresh.id))
    }))

  it('lets a photo only be hidden or restored, and an issue only resolved or reopened', () =>
    withRollback(async (tx) => {
      const { org, photo, issue } = await setup(tx)
      const other = await createReadyFile(tx, org, {
        uploadedBy: org.owner,
        purpose: 'site_photo',
        attached: true,
      })
      await refused(tx, 'diary_photos_fixed', (i) =>
        i.update(diaryPhotos).set({ fileId: other.id }).where(eq(diaryPhotos.id, photo.id)),
      )
      await tx
        .update(diaryPhotos)
        .set({ hiddenAt: new Date(), hiddenByUserId: org.owner.id, hiddenReason: 'Face visible' })
        .where(eq(diaryPhotos.id, photo.id))
      await refused(tx, 'project_issues_fixed', (i) =>
        i
          .update(projectIssues)
          .set({ description: 'Something else' })
          .where(eq(projectIssues.id, issue.id)),
      )
      await tx
        .update(projectIssues)
        .set({ status: 'resolved', resolvedAt: new Date(), resolvedByUserId: org.owner.id })
        .where(eq(projectIssues.id, issue.id))
    }))

  it('holds only site photo uploads', () =>
    withRollback(async (tx) => {
      const { org, entry } = await setup(tx)
      const pdf = await createReadyFile(tx, org, { uploadedBy: org.owner, attached: true })
      const thumb = await createReadyFile(tx, org, {
        uploadedBy: org.owner,
        purpose: 'site_photo',
        attached: true,
      })
      await refused(tx, 'diary_photos_purpose', (i) =>
        i.insert(diaryPhotos).values({
          organizationId: org.id,
          entryId: entry.id,
          position: 5,
          fileId: pdf.id,
          thumbFileId: thumb.id,
          locationSource: 'none',
        }),
      )
    }))

  it('refuses writes under an archived project or company', () =>
    withRollback(async (tx) => {
      const { org, entity, project, entry, issue } = await setup(tx)
      await tx.update(projects).set({ archivedAt: new Date() }).where(eq(projects.id, project.id))
      await refused(tx, 'project_children_writable', (i) => createDiaryEntry(i, org, project))
      await refused(tx, 'project_children_writable', (i) =>
        i.update(diaryEntries).set({ workers: 2 }).where(eq(diaryEntries.id, entry.id)),
      )
      await tx.update(projects).set({ archivedAt: null }).where(eq(projects.id, project.id))
      await archiveEntityRow(tx, entity)
      await refused(tx, 'project_children_writable', (i) =>
        i
          .update(projectIssues)
          .set({ status: 'resolved', resolvedAt: new Date(), resolvedByUserId: org.owner.id })
          .where(eq(projectIssues.id, issue.id)),
      )
    }))

  it('refuses TRUNCATE on all three tables', () =>
    withRollback(async (tx) => {
      const guarded = await truncateGuardedTables(tx)
      expect(guarded).toEqual(
        expect.arrayContaining(['diary_entries', 'diary_photos', 'project_issues']),
      )
    }))

  it('bounds backdating: 30 days on the phone at most, and only a queued entry arrives late', () =>
    withRollback(async (tx) => {
      const { org, project } = await setup(tx)
      const now = new Date()
      const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000)
      const constraintOf = (e: unknown) =>
        (e as { cause?: { constraint?: string } }).cause?.constraint ??
        (e as { constraint?: string }).constraint
      const insert = (savedOnDeviceAt: Date, queued: boolean) =>
        attempt(tx, (i) =>
          createDiaryEntry(i, org, project, { savedOnDeviceAt, receivedAt: now, queued }),
        )
      expect(constraintOf(await insert(ago(31 * 24 * 60), true))).toBe('diary_entries_wait_limit')
      expect(constraintOf(await insert(ago(11), false))).toBe(
        'diary_entries_unqueued_saved_on_arrival',
      )
      expect(await insert(ago(29 * 24 * 60), true)).toBeUndefined()
      expect(await insert(ago(9), false)).toBeUndefined()
    }))

  it('keeps locations to 4 decimal places, whatever is written', () =>
    withRollback(async (tx) => {
      const { org, project } = await setup(tx)
      const now = new Date()
      const [row] = await tx
        .insert(diaryEntries)
        .values({
          organizationId: org.id,
          projectId: project.id,
          clientId: crypto.randomUUID(),
          authorUserId: org.owner.id,
          entryOn: lagosTodayIso(now),
          workDone: 'Blockwork',
          workers: 3,
          latitude: '6.469849',
          longitude: '3.585251',
          locationAccuracyM: 10,
          locatedAt: now,
          savedOnDeviceAt: now,
          receivedAt: now,
        })
        .returning({ lat: diaryEntries.latitude, lng: diaryEntries.longitude })
      expect(row).toEqual({ lat: '6.4698', lng: '3.5853' })
    }))
})
