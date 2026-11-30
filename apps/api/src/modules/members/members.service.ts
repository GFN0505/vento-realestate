import {
  ONE_ACCESS_KIND_MESSAGE,
  type PermissionSet,
  type RequestOutcome,
  type TeamMemberRow,
  type updateMemberAccessInput,
} from '@vento/shared'
import { and, count, eq, isNull, ne, or } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, lockViewer, type ServiceContext } from '@/access/context'
import { type LimitDetails, limitDetailsOf } from '@/access/effective-limits'
import { assertGrantableAccess, type GrantedAccess } from '@/access/grants'
import { replaceMemberLimits } from '@/access/limit-writes'
import { type MemberAction, memberRefusal, needsOwnerName, viewerOf } from '@/access/manage-rules'
import { newOwnerAlerts } from '@/access/new-owner-alerts'
import { firstOwner } from '@/access/who-can-grant'
import { cancelForLeaver, requestOrRun } from '@/approvals/engine'
import { StaleError } from '@/approvals/errors'
import {
  approvalMetadata,
  type ExecuteMeta,
  type ExecuteResult,
  RAN_AT_ONCE,
} from '@/approvals/plugin'
import { clearSecondFactors } from '@/auth/clear-second-factors'
import type { DbOrTx } from '@/db/client'
import { members, roles, sessions, users } from '@/db/schema'
import type { EmailMessage } from '@/email/mailer'
import { twoStepResetAlert } from '@/email/templates/security-alert'
import { badRequest, conflict, forbidden, notFound } from '@/lib/errors'
import { recordAccountEvent, recordAudit } from '@/modules/audit/audit.service'
import { lockOrganization } from '@/modules/organization/organization.service'
import { loadRoles, lockAssignableRoles, onArchivedRole } from '@/modules/roles/roles.service'
import { memberRowById } from '@/modules/team/team.service'
import { activeSuperAdmin } from '@/platform/super-admins'
import { accessUnchanged, snapshotOf } from './access-snapshot'
import { makeOwnerPlugin, type memberAccessPayload } from './approvals'

const isOwnerKey = (key: string | null) => key === 'owner'

type Target = {
  id: string
  userId: string
  name: string
  email: string
  roleId: string
  roleKey: string | null
  roleName: string
  /** What their role can do, for the permission ceiling. */
  permissions: PermissionSet
  /** Current access: company and project rows by name, and the effective companies. */
  limits: LimitDetails
}

/** An active member of this organization, locked for the change. Anything else is not found. */
async function lockTarget(tx: DbOrTx, ctx: ServiceContext, memberId: string): Promise<Target> {
  const [row] = await tx
    .select({
      id: members.id,
      userId: members.userId,
      name: users.name,
      email: users.email,
      roleId: roles.id,
      roleKey: roles.key,
      roleName: roles.name,
    })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .innerJoin(
      roles,
      and(eq(roles.id, members.roleId), eq(roles.organizationId, members.organizationId)),
    )
    .where(
      and(
        eq(members.organizationId, ctx.organizationId),
        eq(members.id, memberId),
        eq(members.status, 'active'),
      ),
    )
    .for('update', { of: members })
  if (!row) throw notFound()
  const [role] = await loadRoles(tx, ctx.organizationId, [row.roleId], { includeArchived: true })
  if (!role) throw notFound()
  const limits = await limitDetailsOf(tx, ctx.organizationId, 'member', row.id)
  return { ...row, permissions: role.permissions, limits }
}

/**
 * Throws the manage rules' refusal (own access, owner only, wider permissions, wider access), if
 * any. The owner's name for "Ask … (owner)" is looked up only when a refusal line needs it.
 */
async function assertMayManage(
  tx: DbOrTx,
  ctx: ServiceContext,
  target: Target,
  action: MemberAction,
  newRole?: { key: string | null; permissions: PermissionSet },
): Promise<void> {
  const viewer = viewerOf(ctx)
  const subject = {
    userId: target.userId,
    name: target.name,
    roleKey: target.roleKey,
    permissions: target.permissions,
    entityIds: target.limits.entityIds,
    projectIds: target.limits.projectIds,
  }
  const ownerName = needsOwnerName(viewer, subject)
    ? ((await firstOwner(tx, ctx.organizationId, ctx.user.id))?.name ?? null)
    : null
  const refusal = memberRefusal(viewer, subject, action, {
    newRoleKey: newRole?.key,
    newRolePermissions: newRole?.permissions,
    ownerName,
  })
  if (refusal) throw forbidden(refusal.reason, refusal.message)
}

async function otherActiveOwners(tx: DbOrTx, ctx: ServiceContext, exceptMemberId: string) {
  const [row] = await tx
    .select({ n: count() })
    .from(members)
    .innerJoin(
      roles,
      and(eq(roles.id, members.roleId), eq(roles.organizationId, members.organizationId)),
    )
    .where(
      and(
        eq(members.organizationId, ctx.organizationId),
        eq(members.status, 'active'),
        eq(roles.key, 'owner'),
        ne(members.id, exceptMemberId),
      ),
    )
  return row?.n ?? 0
}

const lastOwnerMessage = (ctx: ServiceContext) =>
  `${ctx.organizationName} needs at least one owner. Make someone else an owner first.`

/**
 * The audit's words for someone's access: their projects (shown as "Only Victoria Gardens Phase
 * 2"), or their companies, or 'all'.
 */
function accessWords(access: {
  entities: readonly { name: string }[]
  projects: readonly { name: string }[]
}): { entities?: string[] | 'all'; projects?: string[] } {
  if (access.projects.length) return { projects: access.projects.map((p) => p.name).sort() }
  return { entities: access.entities.length ? access.entities.map((e) => e.name).sort() : 'all' }
}

export type MemberAccessPayload = z.output<typeof memberAccessPayload>

type AccessSave = {
  notice: string
  row: TeamMemberRow
  outcome: RequestOutcome
  emails: EmailMessage[]
}

/**
 * Changes someone's role and access (companies or projects). Making someone an owner goes
 * through the approvals engine (decision 0024) and may wait for approval; everything else runs
 * at once.
 */
export async function updateMemberAccess(
  ctx: ServiceContext,
  input: z.output<typeof updateMemberAccessInput>,
): Promise<AccessSave> {
  const result = await ctx.db.transaction(async (tx) => {
    await lockOrganization(tx, ctx.organizationId)
    // The viewer as they are now: a change to their own access waits for this write.
    const live = await lockViewer(tx, ctx)
    const target = await lockTarget(tx, live, input.memberId)
    const payload: MemberAccessPayload = {
      memberId: input.memberId,
      roleId: input.roleId,
      entityIds: input.entityIds,
      projectIds: input.projectIds,
      current: snapshotOf(target.limits),
    }
    const [role] = await lockAssignableRoles(tx, live.organizationId, [input.roleId])
    if (!role) throw notFound()
    if (!(isOwnerKey(role.key) && !isOwnerKey(target.roleKey))) {
      const ran = await applyMemberAccess(tx, live, payload, RAN_AT_ONCE)
      return { ...ran, outcome: { ran: true as const, notice: ran.notice } }
    }
    // Refused requests are never saved: the same checks first, then the engine.
    await assertMayManage(tx, live, target, 'change', role)
    await resolveAccess(tx, live, target, payload)
    const out = await requestOrRun(tx, live, makeOwnerPlugin, { payload, reason: input.reason })
    if (out.ran) {
      const { notice, emails } = out.result
      return { notice, emails, outcome: { ran: true as const, notice } }
    }
    return {
      notice: out.notice,
      emails: out.emails,
      outcome: { ran: false as const, requestId: out.requestId, notice: out.notice },
    }
  })
  const row = await memberRowById(ctx, input.memberId)
  if (!row) throw notFound()
  return { notice: result.notice, row, outcome: result.outcome, emails: result.emails }
}

/**
 * The only writer of a role-and-access change (the make-owner plug-in's execute, and the
 * change above when no approval is involved). Checks everything as `ctx` is now, the projects
 * again too (one may have been archived while a request waited).
 */
export async function applyMemberAccess(
  tx: DbOrTx,
  ctx: ServiceContext,
  input: MemberAccessPayload,
  meta: ExecuteMeta,
): Promise<ExecuteResult> {
  await lockOrganization(tx, ctx.organizationId)
  const live = await lockViewer(tx, ctx)
  const target = await lockTarget(tx, live, input.memberId)
  // A request that waited: the access it was asked against must still be the access now, or
  // "keep their projects" or "all companies" could widen it (applied at once, it always is).
  if (!accessUnchanged(input.current, target.limits)) {
    throw new StaleError('The member’s access changed after the request was made')
  }
  // Locked for share: a delete of this role waits, or wins and this is role_unavailable.
  const [role] = await lockAssignableRoles(tx, live.organizationId, [input.roleId])
  if (!role) throw notFound()
  await assertMayManage(tx, live, target, 'change', role)
  if (isOwnerKey(target.roleKey) && !isOwnerKey(role.key)) {
    if ((await otherActiveOwners(tx, live, target.id)) < 1) {
      throw conflict('last_owner', lastOwnerMessage(live))
    }
  }
  const { granted, keepProjects } = await resolveAccess(tx, live, target, input)

  await onArchivedRole(tx.update(members).set({ roleId: role.id }).where(eq(members.id, target.id)))
  if (!keepProjects) await replaceMemberLimits(tx, live.organizationId, target.id, granted)
  await recordAudit(tx, {
    organizationId: live.organizationId,
    action: 'member.access_changed',
    actor: actorOf(live),
    target: { type: 'member', id: target.id, label: target.name },
    before: { role: target.roleName, ...accessWords(target.limits) },
    after: { role: role.name, ...accessWords(granted) },
    // Role names can repeat in spirit ("Owner (site)"); the console's "new owner" reads the key.
    metadata: { roleKey: role.key, ...approvalMetadata(meta) },
  })
  const emails =
    isOwnerKey(role.key) && !isOwnerKey(target.roleKey)
      ? await newOwnerAlerts(tx, {
          organizationId: live.organizationId,
          organizationName: live.organizationName,
          byName: live.user.name,
          newOwnerName: target.name,
        })
      : []
  const notice =
    role.id === target.roleId
      ? `Access updated for ${target.name}`
      : `${target.name} is now ${role.name}`
  return { notice, emails, afterCommit: null }
}

/**
 * The access a change leaves. `projectIds` omitted keeps the member's project limit as it is
 * (a role change or Undo must never widen access), so their rows aren't touched or re-granted;
 * null clears it and a list replaces it, checked against the granter (projects they already
 * have may stay, archived or not). Keeping a project limit
 * with companies would be two kinds at once.
 */
async function resolveAccess(
  tx: DbOrTx,
  live: ServiceContext,
  target: Target,
  input: Pick<MemberAccessPayload, 'entityIds' | 'projectIds'>,
): Promise<{ granted: GrantedAccess; keepProjects: boolean }> {
  if (input.projectIds === undefined && target.limits.projectIds !== null) {
    if (input.entityIds !== null) throw badRequest('one_access_kind', ONE_ACCESS_KIND_MESSAGE)
    const projects = target.limits.projects.map(({ id, name }) => ({ id, name }))
    return { granted: { entities: [], projects }, keepProjects: true }
  }
  const granted = await assertGrantableAccess(
    tx,
    live,
    { entityIds: input.entityIds, projectIds: input.projectIds ?? null },
    target.limits.projectIds ?? [],
  )
  return { granted, keepProjects: false }
}

/** Who the make-owner plug-in describes: the person and their role now. */
export async function describeTarget(
  tx: DbOrTx,
  organizationId: string,
  memberId: string,
): Promise<{ userId: string; name: string; roleName: string } | null> {
  const [row] = await tx
    .select({ userId: members.userId, name: users.name, roleName: roles.name })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .innerJoin(
      roles,
      and(eq(roles.id, members.roleId), eq(roles.organizationId, members.organizationId)),
    )
    .where(
      and(
        eq(members.organizationId, organizationId),
        eq(members.id, memberId),
        eq(members.status, 'active'),
      ),
    )
  return row ?? null
}

export async function removeMember(
  ctx: ServiceContext,
  memberId: string,
): Promise<{ notice: string }> {
  return ctx.db.transaction(async (tx) => {
    await lockOrganization(tx, ctx.organizationId)
    // The viewer as they are now: a change to their own access waits for this write.
    const live = await lockViewer(tx, ctx)
    const target = await lockTarget(tx, live, memberId)
    await assertMayManage(tx, live, target, 'remove')
    if (isOwnerKey(target.roleKey) && (await otherActiveOwners(tx, live, target.id)) < 1) {
      throw conflict('last_owner', lastOwnerMessage(live))
    }
    await tx
      .update(members)
      .set({ status: 'removed', removedAt: new Date(), removedByUserId: live.user.id })
      .where(eq(members.id, target.id))
    // Their pending approval requests end with them ("Cancelled because Grace Umeh left").
    await cancelForLeaver(tx, {
      organizationId: live.organizationId,
      memberId: target.id,
      makerName: target.name,
      actor: actorOf(live),
    })
    // Their sessions in this organization end at once; sessions in their other organizations stay.
    const ended = await tx
      .delete(sessions)
      .where(
        and(
          eq(sessions.userId, target.userId),
          or(
            eq(sessions.activeOrganizationId, live.organizationId),
            isNull(sessions.activeOrganizationId),
          ),
        ),
      )
      .returning({ id: sessions.id })
    await recordAudit(tx, {
      organizationId: live.organizationId,
      action: 'member.removed',
      actor: actorOf(live),
      target: { type: 'member', id: target.id, label: target.name },
      before: { status: 'active', role: target.roleName },
      after: { status: 'removed' },
    })
    await recordAudit(tx, {
      organizationId: live.organizationId,
      action: 'session.revoked_by_removal',
      actor: actorOf(live),
      target: { type: 'user', id: target.userId, label: target.name },
      metadata: { count: ended.length },
    })
    return { notice: `${target.name} removed. History kept.` }
  })
}

/**
 * For a lost phone and lost backup codes. Two-step is per person, so this reaches every
 * organization they belong to. A reset alone must never open the account to whoever asked
 * for it (an admin elsewhere, or someone who knows the password): every session ends and
 * sign-in stays refused until the person sets a new password from the emailed link. The
 * router sends that link and the security alert after commit.
 */
export async function resetMemberTwoStep(
  ctx: ServiceContext,
  memberId: string,
): Promise<{ notice: string; emails: EmailMessage[]; resetPasswordFor: string }> {
  return ctx.db.transaction(async (tx) => {
    // Serialises with other access changes, so two people resetting each other can't deadlock.
    await lockOrganization(tx, ctx.organizationId)
    // The viewer as they are now: a change to their own access waits for this write.
    const live = await lockViewer(tx, ctx)
    const target = await lockTarget(tx, live, memberId)
    await assertMayManage(tx, live, target, 'reset')
    // Backstop: staff accounts can't be members (decision 0023), and a super-admin's two-step
    // guards every customer (audit M1), so only Vento Real Estate resets it.
    if (await activeSuperAdmin(tx, target.userId)) {
      throw forbidden(
        'permission',
        'Vento Real Estate staff reset two-step with Vento Real Estate.',
      )
    }
    const cleared = await clearSecondFactors(tx, target.userId, { mode: 'reset' })
    await recordAccountEvent(tx, {
      userId: target.userId,
      action: 'two_step.reset',
      actor: actorOf(live),
      target: { type: 'user', id: target.userId, label: target.name },
      metadata: {
        resetFrom: live.organizationName,
        sessionsEnded: cleared.sessionsEnded,
        passkeysRemoved: cleared.passkeysRemoved,
      },
    })
    const alert = twoStepResetAlert({ byName: live.user.name })
    return {
      notice: `Two-step reset for ${target.name}. We've emailed them a link to set a new password.`,
      emails: [{ to: target.email, tag: 'security_alert', ...alert }],
      resetPasswordFor: target.email,
    }
  })
}
