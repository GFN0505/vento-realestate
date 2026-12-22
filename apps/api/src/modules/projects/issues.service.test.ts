import { and, eq, like, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, diaryPhotos, projects } from '@/db/schema'
import { withRollback } from '@/test/db'
import {
  createDiaryEntry,
  createEntity,
  createIssue,
  createMember,
  createOrganization,
  createProject,
} from '@/test/factories'
import { diaryFixture, diaryWorld } from './diary.test-world'
import { openDaysOf } from './issues.service'

const DAY = 86_400_000

describe('projects.issues', () => {
  it('resolves and reopens idempotently, auditing each move once', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const entry = await createDiaryEntry(tx, w.org, w.vg, {
        author: w.halima.user,
        areaId: w.area('Block B'),
      })
      const issue = await createIssue(tx, w.org, entry)
      const resolved = await w.client.projects.issues.resolve({ id: issue.id })
      expect(resolved).toMatchObject({
        status: 'resolved',
        resolvedBy: { name: 'Kunle Ojo' },
        raisedBy: { name: 'Halima Yusuf' },
        area: { name: 'Block B' },
      })
      expect((await w.client.projects.issues.resolve({ id: issue.id })).resolvedAt).toBe(
        resolved.resolvedAt,
      )
      const reopened = await w.client.projects.issues.reopen({ id: issue.id })
      expect(reopened).toMatchObject({ status: 'open', resolvedBy: null, resolvedAt: null })
      await w.client.projects.issues.reopen({ id: issue.id })
      const events = await tx
        .select({ action: auditEvents.action })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            like(auditEvents.action, 'projects.issue.%'),
          ),
        )
        .orderBy(auditEvents.createdAt, auditEvents.id)
      expect(events.map((e) => e.action)).toEqual([
        'projects.issue.resolved',
        'projects.issue.reopened',
      ])
    }))

  it('counts open issues by type whatever the filter, and lists open ones first', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const issue = async (type: 'safety' | 'quality' | 'other', resolved = false) => {
        const entry = await createDiaryEntry(tx, w.org, w.vg)
        return createIssue(tx, w.org, entry, {
          type,
          ...(resolved && { resolvedBy: w.kunle.user }),
        })
      }
      await issue('safety')
      await issue('quality')
      await issue('quality')
      await issue('other', true)
      const open = await w.client.projects.issues.list({})
      expect(open).toMatchObject({
        total: 3,
        counts: { open: 3, safety: 1, quality: 2, other: 0 },
      })
      const resolved = await w.client.projects.issues.list({ status: 'resolved' })
      expect(resolved.items.map((i) => i.type)).toEqual(['other'])
      expect(resolved.counts.open).toBe(3)
      const all = await w.client.projects.issues.list({ status: 'all' })
      expect(all.items.map((i) => i.status)).toEqual(['open', 'open', 'open', 'resolved'])
      expect((await w.client.projects.issues.list({ type: 'quality' })).total).toBe(2)
    }))

  it('needs Projects edit to resolve, and refuses one on an archived entry or project', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const viewer = await createMember(tx, w.org, { role: 'viewer' })
      const entry = await createDiaryEntry(tx, w.org, w.vg, { archived: true })
      const issue = await createIssue(tx, w.org, entry)
      await expect(
        w.as(viewer.user).projects.issues.resolve({ id: issue.id }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', data: { reason: 'permission' } })
      await expect(w.client.projects.issues.resolve({ id: issue.id })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'entry_archived' },
      })
      const other = await createProject(tx, w.org, { entityId: w.victoria.id, name: 'Old estate' })
      const live = await createIssue(tx, w.org, await createDiaryEntry(tx, w.org, other))
      await tx.update(projects).set({ archivedAt: new Date() }).where(eq(projects.id, other.id))
      await expect(w.client.projects.issues.resolve({ id: live.id })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'project_archived' },
      })
    }))

  it('gets one issue as its list row, with one audited thumbnail link', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const ids = await diaryFixture(tx, w.org, w.vg.id)
      const [listed] = (await w.client.projects.issues.list({})).items
      const got = await w.client.projects.issues.get({ id: ids.issue })
      expect(got).toMatchObject({ id: ids.issue, thumb: { photoId: ids.photo } })
      expect({ ...got, thumb: { photoId: got.thumb?.photoId }, linksExpireAt: null }).toEqual({
        ...listed,
        thumb: { photoId: listed?.thumb?.photoId },
        linksExpireAt: null,
      })
      expect(got.linksExpireAt).not.toBeNull()
      const links = await tx
        .select({ target: auditEvents.targetId })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'projects.file.link_issued'),
            eq(auditEvents.targetId, ids.issue),
          ),
        )
      expect(links).toHaveLength(1)
    }))

  it('gives no link for a hidden photo, and signs nothing', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const ids = await diaryFixture(tx, w.org, w.vg.id)
      await tx
        .update(diaryPhotos)
        .set({ hiddenAt: new Date(), hiddenByUserId: w.kunle.user.id, hiddenReason: 'Face' })
        .where(eq(diaryPhotos.id, ids.photo))
      const got = await w.client.projects.issues.get({ id: ids.issue })
      expect(got).toMatchObject({ id: ids.issue, thumb: null, linksExpireAt: null })
      const links = await tx
        .select({ id: auditEvents.id })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'projects.file.link_issued'),
          ),
        )
      expect(links).toEqual([])
    }))

  it('answers NOT_FOUND to Halima outside her project, and for another organization or no issue', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const mine = await diaryFixture(tx, w.org, w.vg.id)
      const phase3 = await createProject(tx, w.org, { entityId: w.victoria.id, name: 'Phase 3' })
      const notHers = await diaryFixture(tx, w.org, phase3.id)
      expect((await w.halimaClient.projects.issues.get({ id: mine.issue })).id).toBe(mine.issue)
      await expect(w.halimaClient.projects.issues.get({ id: notHers.issue })).rejects.toMatchObject(
        { code: 'NOT_FOUND' },
      )
      const other = await createOrganization(tx)
      const entity = await createEntity(tx, other)
      const theirs = await diaryFixture(
        tx,
        other,
        (await createProject(tx, other, { entityId: entity.id })).id,
      )
      // An id no issue has: a fresh v7 (the input refuses other versions).
      const [unused] = (await tx.execute<{ id: string }>(sql`select uuidv7() as id`)).rows
      for (const id of [theirs.issue, unused?.id ?? '']) {
        await expect(w.client.projects.issues.get({ id })).rejects.toMatchObject({
          code: 'NOT_FOUND',
        })
      }
    }))

  it('counts open days in Lagos days, to now or to when it was resolved', () => {
    const raised = new Date('2026-11-27T22:30:00Z') // 23:30 on 27 Nov in Lagos
    expect(openDaysOf(raised, null, new Date('2026-11-30T09:00:00Z'))).toBe(3)
    expect(openDaysOf(raised, new Date('2026-11-28T08:00:00Z'), new Date(Date.now() + DAY))).toBe(1)
  })
})
