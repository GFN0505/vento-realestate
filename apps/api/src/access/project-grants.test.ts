import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { auditEvents, projects } from '@/db/schema'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { acceptInvitation, previewInvitation } from '@/modules/invitations/invitations.service'
import { uniqueEmail, withRollback } from '@/test/db'
import {
  createEntity,
  createInvitation,
  createMember,
  createOrganization,
  createProject,
  createUser,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { type ProjectLimitsWorld, projectLimitsWorld } from './project-limits.test-world'

// Granting project limits (plan §5, decision 0030): one kind of access at a time, and a granter
// gives only projects inside their own access.

describe('granting project access', () => {
  it('limits a member to a project, audited with its name, and back to companies', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      const grace = await createMember(tx, w.org, { role: 'sales', name: 'Grace Umeh' })
      const owner = w.as(w.org.owner)
      const sales = w.org.roleIds.get('sales') ?? ''
      const saved = await owner.members.updateAccess({
        memberId: grace.member.id,
        roleId: sales,
        entityIds: null,
        projectIds: [w.vg2.id],
      })
      expect(saved.row.access).toEqual({
        kind: 'projects',
        projects: [{ id: w.vg2.id, name: 'Victoria Gardens Phase 2' }],
        hiddenCount: 0,
      })
      const me = await w.as(grace.user).account.me()
      expect(me.member).toMatchObject({ entityIds: [w.victoria.id], projectIds: [w.vg2.id] })
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'member.access_changed'),
          ),
        )
      expect([event?.before, event?.after]).toEqual([
        { role: 'Sales', entities: 'all' },
        { role: 'Sales', projects: ['Victoria Gardens Phase 2'] },
      ])
      const back = await owner.members.updateAccess({
        memberId: grace.member.id,
        roleId: sales,
        entityIds: [w.parkview.id],
        projectIds: null,
      })
      expect(back.row.access).toMatchObject({ kind: 'some', entities: [{ id: w.parkview.id }] })
      expect((await w.as(grace.user).account.me()).member?.projectIds).toBeNull()
    }))

  it('keeps a project limit through a role change that leaves projectIds out', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      const saved = await w.as(w.org.owner).members.updateAccess({
        memberId: w.halima.member.id,
        roleId: w.org.roleIds.get('sales') ?? '',
        entityIds: null,
      })
      expect(saved.row).toMatchObject({
        role: { key: 'sales' },
        access: { kind: 'projects', projects: [{ id: w.vg2.id }] },
      })
      const { member } = await w.ctxOf(w.halima.user)
      expect([member.entityIds, member.projectIds]).toEqual([[w.victoria.id], [w.vg2.id]])
      const [event] = await tx
        .select({ after: auditEvents.after })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'member.access_changed'),
          ),
        )
      expect(event?.after).toEqual({ role: 'Sales', projects: ['Victoria Gardens Phase 2'] })
    }))

  it('keeps an archived project in a kept limit (nothing is granted again)', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      await w.as(w.org.owner).projects.archive({ id: w.vg2.id })
      await w.as(w.org.owner).members.updateAccess({
        memberId: w.halima.member.id,
        roleId: w.org.roleIds.get('viewer') ?? '',
        entityIds: null,
      })
      expect((await w.ctxOf(w.halima.user)).member.projectIds).toEqual([w.vg2.id])
    }))

  it('clears a project limit only when projectIds is null', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      await w.as(w.org.owner).members.updateAccess({
        memberId: w.halima.member.id,
        roleId: w.org.roleIds.get('project_manager') ?? '',
        entityIds: null,
        projectIds: null,
      })
      const { member } = await w.ctxOf(w.halima.user)
      expect([member.entityIds, member.projectIds]).toEqual([null, null])
    }))

  it('refuses companies while the project limit is kept', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      await expect(
        w.as(w.org.owner).members.updateAccess({
          memberId: w.halima.member.id,
          roleId: w.org.roleIds.get('project_manager') ?? '',
          entityIds: [w.victoria.id],
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'one_access_kind' } })
      expect((await w.ctxOf(w.halima.user)).member.projectIds).toEqual([w.vg2.id])
    }))

  it('refuses companies and projects together', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      await expect(
        w.as(w.org.owner).members.updateAccess({
          memberId: w.halima.member.id,
          roleId: w.org.roleIds.get('project_manager') ?? '',
          entityIds: [w.victoria.id],
          projectIds: [w.vg2.id],
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    }))

  it('lets a granter limited to projects give only their own projects', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      const admin = await createMember(tx, w.org, { role: 'admin', projectIds: [w.vg2.id] })
      const target = await createMember(tx, w.org, { role: 'sales', projectIds: [w.vg2.id] })
      const give = (access: { entityIds: string[] | null; projectIds?: string[] | null }) =>
        w.as(admin.user).members.updateAccess({
          memberId: target.member.id,
          roleId: w.org.roleIds.get('sales') ?? '',
          ...access,
        })
      const limit = { code: 'FORBIDDEN', data: { reason: 'project_limit' } }
      await expect(give({ entityIds: [w.victoria.id], projectIds: null })).rejects.toMatchObject(
        limit,
      )
      await expect(give({ entityIds: null, projectIds: null })).rejects.toMatchObject(limit)
      await expect(give({ entityIds: null, projectIds: [w.vg3.id] })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      const saved = await give({ entityIds: null, projectIds: [w.vg2.id] })
      expect(saved.row.access).toMatchObject({ kind: 'projects', projects: [{ id: w.vg2.id }] })
    }))

  it('lets a granter limited to a company give that company’s projects only', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      const admin = await createMember(tx, w.org, { role: 'admin', entityIds: [w.victoria.id] })
      const target = await createMember(tx, w.org, { role: 'sales', entityIds: [w.victoria.id] })
      const give = (projectIds: string[]) =>
        w.as(admin.user).members.updateAccess({
          memberId: target.member.id,
          roleId: w.org.roleIds.get('sales') ?? '',
          entityIds: null,
          projectIds,
        })
      await expect(give([w.parkviewProject.id])).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect((await give([w.vg3.id])).row.access).toMatchObject({
        kind: 'projects',
        projects: [{ name: 'Victoria Gardens Phase 3' }],
      })
    }))

  it('refuses an archived project, an unknown one and another organization’s', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      const archived = await createProject(tx, w.org, {
        entityId: w.victoria.id,
        name: 'Victoria Gardens Phase 1',
        archived: true,
      })
      const theirs = await createOrganization(tx)
      const theirProject = await createProject(tx, theirs, {
        entityId: (await createEntity(tx, theirs)).id,
      })
      const give = (projectIds: string[]) =>
        w.as(w.org.owner).members.updateAccess({
          memberId: w.halima.member.id,
          roleId: w.org.roleIds.get('project_manager') ?? '',
          entityIds: null,
          projectIds,
        })
      await expect(give([archived.id])).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'project_unavailable' },
        message: 'Victoria Gardens Phase 1 is archived. Choose another project.',
      })
      for (const id of ['01936f1e-8b2a-7c3d-9e4f-5a6b7c8d9e0f', theirProject.id]) {
        await expect(give([id])).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
    }))

  it('keeps a project she already has, archived since, when the rest of her limit changes', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      const owner = w.as(w.org.owner)
      await owner.projects.archive({ id: w.vg2.id })
      const saved = await owner.members.updateAccess({
        memberId: w.halima.member.id,
        roleId: w.org.roleIds.get('project_manager') ?? '',
        entityIds: null,
        projectIds: [w.vg2.id, w.vg3.id],
      })
      expect(saved.row.access).toMatchObject({
        kind: 'projects',
        projects: [{ id: w.vg2.id }, { id: w.vg3.id }],
      })
      expect((await w.ctxOf(w.halima.user)).member.projectIds?.sort()).toEqual(
        [w.vg2.id, w.vg3.id].sort(),
      )
    }))

  it('refuses a newly added archived project by name', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      const owner = w.as(w.org.owner)
      await owner.projects.archive({ id: w.vg3.id })
      await expect(
        owner.members.updateAccess({
          memberId: w.halima.member.id,
          roleId: w.org.roleIds.get('project_manager') ?? '',
          entityIds: null,
          projectIds: [w.vg2.id, w.vg3.id],
        }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'project_unavailable' },
        message: 'Victoria Gardens Phase 3 is archived. Choose another project.',
      })
      expect((await w.ctxOf(w.halima.user)).member.projectIds).toEqual([w.vg2.id])
    }))

  it('tells the web which of the member’s projects are archived', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      await createMember(tx, w.org, { role: 'viewer' })
      await w.as(w.org.owner).projects.archive({ id: w.vg2.id })
      const me = await w.as(w.halima.user).account.me()
      expect(me.member?.projects).toEqual([
        { id: w.vg2.id, name: 'Victoria Gardens Phase 2', archived: true },
      ])
      expect((await w.as(w.org.owner).account.me()).member?.projects).toBeNull()
    }))

  it('answers NOT_FOUND to projects when Projects isn’t available', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx, { planKey: 'starter' })
      const entity = await createEntity(tx, org)
      const project = await createProject(tx, org, { entityId: entity.id })
      const grace = await createMember(tx, org, { role: 'sales' })
      await expect(
        clientAs(tx, org.owner).client.members.updateAccess({
          memberId: grace.member.id,
          roleId: org.roleIds.get('sales') ?? '',
          entityIds: null,
          projectIds: [project.id],
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('refuses Halima a new project: it would sit outside her limit', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      await expect(
        w.as(w.halima.user).projects.create({
          name: 'Victoria Gardens Phase 4',
          entityId: w.victoria.id,
          type: 'apartments',
          state: 'Lagos',
          lga: 'Eti-Osa',
        }),
      ).rejects.toMatchObject({
        code: 'FORBIDDEN',
        data: { reason: 'project_limit_create' },
        message:
          "Your access is limited to chosen projects, so you can't add new ones. Ask your organization owner.",
      })
    }))
})

describe('inviting with project access', () => {
  it('invites with a project, names it in the email and preview, and copies it on joining', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      const email = uniqueEmail('halima')
      const { client, mailer } = clientAs(tx, w.org.owner)
      const sent = await client.invitations.create({
        items: [{ email, roleId: w.org.roleIds.get('project_manager') ?? '' }],
        entityIds: null,
        projectIds: [w.vg2.id],
      })
      expect(sent.invitations[0]?.access).toMatchObject({
        kind: 'projects',
        projects: [{ name: 'Victoria Gardens Phase 2' }],
      })
      expect(mailer.messages.find((m) => m.to === email)?.text).toContain(
        'Access: Only Victoria Gardens Phase 2',
      )
      const [event] = await tx
        .select({ after: auditEvents.after })
        .from(auditEvents)
        .where(
          and(eq(auditEvents.organizationId, w.org.id), eq(auditEvents.action, 'invitation.sent')),
        )
      expect(event?.after).toMatchObject({ projects: ['Victoria Gardens Phase 2'] })
      const { token } = await createInvitation(tx, w.org, {
        role: 'project_manager',
        projectIds: [w.vg2.id],
      })
      const preview = await previewInvitation(tx, token)
      expect({ entities: preview.entities, projects: preview.projects }).toEqual({
        entities: 'all',
        projects: ['Victoria Gardens Phase 2'],
      })
    }))

  it('copies the projects to the new member, or refuses when one was archived meanwhile', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      const join = async (archiveFirst: boolean) => {
        const user = await createUser(tx, { name: 'Halima Yusuf', email: uniqueEmail('joiner') })
        const { token } = await createInvitation(tx, w.org, {
          role: 'project_manager',
          email: user.email,
          projectIds: [w.vg3.id],
        })
        if (archiveFirst) {
          await tx
            .update(projects)
            .set({ archivedAt: new Date(), archivedByUserId: w.org.owner.id })
            .where(eq(projects.id, w.vg3.id))
        }
        await acceptInvitation(tx, { user, session: { id: crypto.randomUUID() } }, token)
        return (await w.ctxOf(user)).member
      }
      expect(await join(false)).toMatchObject({
        entityIds: [w.victoria.id],
        projectIds: [w.vg3.id],
      })
      await expect(join(true)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'project_unavailable' },
      })
    }))
})

describe('make someone an owner, with project access', () => {
  const makeOwner = async (tx: DbOrTx, w: ProjectLimitsWorld, projectIds?: string[]) => {
    await seedDefaultRules(tx, w.org.id, w.org.ownerMemberId)
    const sent = await w.as(w.org.owner).members.updateAccess({
      memberId: w.halima.member.id,
      roleId: w.org.roleIds.get('owner') ?? '',
      entityIds: null,
      ...(projectIds && { projectIds }),
      reason: 'Halima runs Phase 2 for the board',
    })
    if (sent.outcome?.ran !== false) throw new Error('expected a request')
    return sent.outcome.requestId
  }

  it('carries the projects in the request and checks newly added ones again on approval', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      const bisi = await createMember(tx, w.org, { role: 'owner', name: 'Bisi Lawal' })
      const requestId = await makeOwner(tx, w, [w.vg2.id, w.vg3.id])
      const approver = w.as(bisi.user)
      const detail = await approver.approvals.get({ id: requestId })
      expect(detail.summary.changes).toContainEqual({
        field: 'Access',
        before: 'Only Victoria Gardens Phase 2',
        after: 'Only Victoria Gardens Phase 2 and Victoria Gardens Phase 3',
      })
      await w.as(w.org.owner).projects.archive({ id: w.vg3.id })
      await expect(
        approver.approvals.decide({ requestId, decision: 'approve' }),
      ).rejects.toMatchObject({ data: { reason: 'approval_stale' } })
      expect((await w.ctxOf(w.halima.user)).member.roleKey).toBe('project_manager')
    }))

  it('shows the kept access to the approver when the request keeps her projects', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      const bisi = await createMember(tx, w.org, { role: 'owner', name: 'Bisi Lawal' })
      const requestId = await makeOwner(tx, w)
      const detail = await w.as(bisi.user).approvals.get({ id: requestId })
      expect(detail.summary.changes).toContainEqual({
        field: 'Access',
        before: 'Only Victoria Gardens Phase 2',
        after: 'Only Victoria Gardens Phase 2',
      })
      await w.as(bisi.user).approvals.decide({ requestId, decision: 'approve' })
      const { member } = await w.ctxOf(w.halima.user)
      expect([member.roleKey, member.projectIds]).toEqual(['owner', [w.vg2.id]])
    }))

  it('goes stale, never widening, when her access changes while the request waits', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      const bisi = await createMember(tx, w.org, { role: 'owner', name: 'Bisi Lawal' })
      const requestId = await makeOwner(tx, w)
      // Another admin moves her to Parkview: "keep her projects" now means nothing.
      const admin = await createMember(tx, w.org, { role: 'admin', name: 'Tunde Bello' })
      await w.as(admin.user).members.updateAccess({
        memberId: w.halima.member.id,
        roleId: w.org.roleIds.get('project_manager') ?? '',
        entityIds: [w.parkview.id],
        projectIds: null,
      })
      await expect(
        w.as(bisi.user).approvals.decide({ requestId, decision: 'approve' }),
      ).rejects.toMatchObject({ data: { reason: 'approval_stale' } })
      const { member } = await w.ctxOf(w.halima.user)
      expect([member.roleKey, member.entityIds, member.projectIds]).toEqual([
        'project_manager',
        [w.parkview.id],
        null,
      ])
    }))
})
