import { and, eq, like } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, projects } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createDiaryEntry, createIssue, createMember, createProject } from '@/test/factories'
import { diaryWorld } from './diary.test-world'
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

  it('counts open days in Lagos days, to now or to when it was resolved', () => {
    const raised = new Date('2026-11-27T22:30:00Z') // 23:30 on 27 Nov in Lagos
    expect(openDaysOf(raised, null, new Date('2026-11-30T09:00:00Z'))).toBe(3)
    expect(openDaysOf(raised, new Date('2026-11-28T08:00:00Z'), new Date(Date.now() + DAY))).toBe(1)
  })
})
