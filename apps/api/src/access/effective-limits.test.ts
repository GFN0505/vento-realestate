import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { couldApprove, draftTarget } from '@/approvals/eligibility'
import { auditEvents, projects } from '@/db/schema'
import { encumbranceRecordedEmails } from '@/modules/land/encumbrance-emails'
import { withRollback } from '@/test/db'
import { createApprovalRule, createMember, createParcel } from '@/test/factories'
import { projectLimitsWorld } from './project-limits.test-world'

// Effective limits (decision 0030): every reader of access limits goes through
// effective-limits.ts, so a member limited to projects is never read as "all companies".

describe('effective limits', () => {
  it('reads no limits as all companies and no project limit', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      const { member } = await w.ctxOf(w.org.owner)
      expect({ entityIds: member.entityIds, projectIds: member.projectIds }).toEqual({
        entityIds: null,
        projectIds: null,
      })
    }))

  it('reads a company limit as those companies', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      const funmi = await createMember(tx, w.org, { role: 'admin', entityIds: [w.parkview.id] })
      const { member } = await w.ctxOf(funmi.user)
      expect([member.entityIds, member.projectIds]).toEqual([[w.parkview.id], null])
    }))

  it('reads a project limit as those projects and their companies', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      const { member } = await w.ctxOf(w.halima.user)
      expect([member.entityIds, member.projectIds]).toEqual([[w.victoria.id], [w.vg2.id]])
    }))

  it('intersects companies with the projects’ companies when both are set', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      const both = await createMember(tx, w.org, {
        role: 'project_manager',
        entityIds: [w.victoria.id, w.parkview.id],
        projectIds: [w.vg2.id],
      })
      const apart = await createMember(tx, w.org, {
        role: 'project_manager',
        entityIds: [w.parkview.id],
        projectIds: [w.vg2.id],
      })
      expect((await w.ctxOf(both.user)).member.entityIds).toEqual([w.victoria.id])
      // Limited, with nothing left: an empty list, never null (all companies).
      expect((await w.ctxOf(apart.user)).member.entityIds).toEqual([])
    }))

  it('loses a company when a project moves under a company limit, and never gains one', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      const both = await createMember(tx, w.org, {
        role: 'project_manager',
        entityIds: [w.victoria.id],
        projectIds: [w.vg2.id],
      })
      await tx.update(projects).set({ entityId: w.parkview.id }).where(eq(projects.id, w.vg2.id))
      expect((await w.ctxOf(both.user)).member.entityIds).toEqual([])
      // A project limit alone follows its project to the new company (plan risk 12).
      expect((await w.ctxOf(w.halima.user)).member.entityIds).toEqual([w.parkview.id])
    }))

  it('notes in the audit whose companies moved with a project that changed company', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      await createMember(tx, w.org, { role: 'project_manager', projectIds: [w.vg3.id] })
      await w.as(w.org.owner).projects.update({
        id: w.vg2.id,
        expectedVersion: 1,
        entityId: w.parkview.id,
      })
      const [event] = await tx
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'projects.project.updated'),
          ),
        )
      expect(event?.metadata).toMatchObject({
        entityId: w.parkview.id,
        fromEntityId: w.victoria.id,
        membersCompaniesMoved: [w.halima.member.id],
      })
    }))

  it('keeps an archived project in the limit, readable but not writable', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      await w.as(w.org.owner).projects.archive({ id: w.vg2.id })
      const { member } = await w.ctxOf(w.halima.user)
      expect([member.entityIds, member.projectIds]).toEqual([[w.victoria.id], [w.vg2.id]])
      const halima = w.as(w.halima.user)
      expect((await halima.projects.get({ id: w.vg2.id })).name).toBe('Victoria Gardens Phase 2')
      await expect(
        halima.projects.update({ id: w.vg2.id, expectedVersion: 2, plannedUnits: 10 }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'project_archived' } })
    }))
})

describe('effective limits: every reader treats Halima as limited to Victoria Gardens Dev. Ltd', () => {
  it('refuses her organization-wide changes (requireAllEntities)', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      const admin = await createMember(tx, w.org, { role: 'admin', projectIds: [w.vg2.id] })
      await expect(
        w.as(admin.user).entities.create({ name: 'New SPV Ltd', type: 'spv' }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', data: { reason: 'all_entities_required' } })
    }))

  it('makes her eligible to approve in her company only, never organization-wide', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      const pm = w.org.roleIds.get('project_manager') ?? ''
      const eligible = async (entityId: string | null) => {
        const target = draftTarget({
          roleIds: [pm],
          module: 'projects',
          entityId,
          makerUserId: null,
        })
        const result = await tx.execute<{ ok: boolean }>(
          sql`select ${couldApprove(target)} as ok from members m where m.id = ${w.halima.member.id}`,
        )
        return result.rows[0]?.ok
      }
      expect([await eligible(w.victoria.id), await eligible(w.parkview.id)]).toEqual([true, false])
      expect(await eligible(null)).toBe(false)
    }))

  it('shows a rule gap for the companies she can’t approve in', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      // The only Land & legal person is limited to a Victoria Gardens project.
      await createMember(tx, w.org, { role: 'land_legal', projectIds: [w.vg2.id] })
      await createApprovalRule(tx, w.org, {
        actionKey: 'land.encumbrance.clear',
        steps: [['land_legal']],
        entityIds: [w.victoria.id, w.parkview.id],
      })
      const list = await w.as(w.org.owner).approvalRules.list()
      const rule = list.items
        .find((g) => g.actionKey === 'land.encumbrance.clear')
        ?.rules.find((r) => r.entities !== 'all')
      expect(rule?.gaps.map((g) => g.entity?.name)).toEqual(['Parkview Residences SPV Ltd'])
    }))

  it('emails an owner limited to a project only about their project’s company', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      const limited = await createMember(tx, w.org, {
        role: 'owner',
        projectIds: [w.parkviewProject.id],
      })
      const everywhere = await createMember(tx, w.org, { role: 'owner' })
      const ctx = await w.ctxOf(w.org.owner)
      const recipients = async (entityId: string) => {
        const parcel = await createParcel(tx, w.org, { entityId })
        const emails = await encumbranceRecordedEmails(tx, ctx, {
          parcel: { id: parcel.id, name: parcel.name, entityId },
          type: 'caveat',
          servedOn: '2026-11-04',
          blocksSales: true,
        })
        return emails.map((e) => e.to).sort()
      }
      expect(await recipients(w.victoria.id)).toEqual([everywhere.user.email])
      expect(await recipients(w.parkview.id)).toEqual(
        [everywhere.user.email, limited.user.email].sort(),
      )
    }))

  it('counts her among the people left with no company when hers is archived', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      const preview = await w.as(w.org.owner).entities.archivePreview({ id: w.victoria.id })
      expect(preview.members).toEqual({ count: 1, names: ['Halima Yusuf'] })
      const other = await w.as(w.org.owner).entities.archivePreview({ id: w.parkview.id })
      expect(other.members).toEqual({ count: 0, names: [] })
    }))

  it('lists her on Team under her project’s company only, naming her project', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      const owner = w.as(w.org.owner)
      const names = async (entityId: string) =>
        (await owner.team.list({ entityId })).items.map((r) => (r.kind === 'member' ? r.name : ''))
      expect(await names(w.victoria.id)).toContain('Halima Yusuf')
      expect(await names(w.parkview.id)).not.toContain('Halima Yusuf')
      const row = (await owner.team.list({ q: 'Halima' })).items[0]
      expect(row).toMatchObject({
        access: {
          kind: 'projects',
          projects: [{ id: w.vg2.id, name: 'Victoria Gardens Phase 2' }],
          hiddenCount: 0,
        },
      })
    }))

  it('counts, never names, her project to an admin limited to another company', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      const funmi = await createMember(tx, w.org, { role: 'admin', entityIds: [w.parkview.id] })
      const all = await w.as(funmi.user).team.list({ q: 'Halima' })
      expect(all.items[0]).toMatchObject({
        access: { kind: 'projects', projects: [], hiddenCount: 1 },
        can: { changeAccess: false },
        readOnly: { reason: 'wider_access' },
      })
    }))

  it('offers her as manager of her own project only', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      const owner = w.as(w.org.owner)
      const offered = async (projectId?: string) =>
        (await owner.projects.managerOptions({ entityId: w.victoria.id, projectId })).items.some(
          (m) => m.memberId === w.halima.member.id,
        )
      expect([await offered(w.vg2.id), await offered(w.vg3.id), await offered()]).toEqual([
        true,
        false,
        false,
      ])
      await expect(
        owner.projects.update({
          id: w.vg3.id,
          expectedVersion: 1,
          managerMemberId: w.halima.member.id,
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'manager_unavailable' } })
      const saved = await owner.projects.update({
        id: w.vg2.id,
        expectedVersion: 1,
        managerMemberId: w.halima.member.id,
      })
      expect(saved.manager?.name).toBe('Halima Yusuf')
    }))
})

/** Every non-test source file under apps/api/src. */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return path.endsWith('.ts') && !path.endsWith('.test.ts') ? [path] : []
  })
}

// The tables themselves (their schema), the seed and factories that write them, the one writer
// (limit-writes.ts, which stores what grants.ts allowed), and this file's subject.
const ALLOWED = new Set([
  'access/effective-limits.ts',
  'access/limit-writes.ts',
  'db/schema/access.ts',
  'db/schema/project-limits.ts',
  'db/seed.ts',
  'test/factories.ts',
])

const LIMIT_TABLES =
  /\b(member|invitation)_(entity|project)_limits\b|\b(member|invitation)(Entity|Project)Limits\b/

describe('effective limits: the grep guard', () => {
  it('finds the limit tables read nowhere but effective-limits.ts and limit-writes.ts', () => {
    const root = join(import.meta.dirname, '..')
    const readers = sourceFiles(root)
      .filter((path) => LIMIT_TABLES.test(readFileSync(path, 'utf8')))
      .map((path) => relative(root, path))
      .filter((path) => !ALLOWED.has(path))
    expect(readers).toEqual([])
  })
})
