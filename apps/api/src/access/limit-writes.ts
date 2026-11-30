import { and, eq, notInArray } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import {
  invitationEntityLimits,
  invitationProjectLimits,
  memberEntityLimits,
  memberProjectLimits,
  projects,
  users,
} from '@/db/schema'
import { conflict } from '@/lib/errors'

// The only writers of access limit rows (decision 0030); effective-limits.ts is the only reader.
// Callers check the grant first (access/grants.ts); these just store it. The 0031 triggers
// refuse inserting an archived project, so a project the member already holds is never
// deleted and inserted again: that would refuse a limit that is allowed to keep it.

type Ref = { id: string }
export type LimitRows = { entities: readonly Ref[]; projects: readonly Ref[] }

/** One kind of access at a time: rows no longer wanted go, new ones go in, kept ones stay. */
export async function replaceMemberLimits(
  tx: DbOrTx,
  organizationId: string,
  memberId: string,
  granted: LimitRows,
): Promise<void> {
  await tx.delete(memberEntityLimits).where(eq(memberEntityLimits.memberId, memberId))
  if (granted.entities.length) {
    await tx
      .insert(memberEntityLimits)
      .values(granted.entities.map((e) => ({ organizationId, memberId, entityId: e.id })))
  }
  const wanted = [...new Set(granted.projects.map((p) => p.id))]
  const ofMember = eq(memberProjectLimits.memberId, memberId)
  await tx
    .delete(memberProjectLimits)
    .where(
      wanted.length ? and(ofMember, notInArray(memberProjectLimits.projectId, wanted)) : ofMember,
    )
  if (!wanted.length) return
  const kept = await tx
    .select({ projectId: memberProjectLimits.projectId })
    .from(memberProjectLimits)
    .where(ofMember)
  const held = new Set(kept.map((r) => r.projectId))
  const added = wanted.filter((id) => !held.has(id))
  if (added.length) {
    await tx
      .insert(memberProjectLimits)
      .values(added.map((projectId) => ({ organizationId, memberId, projectId })))
  }
}

/** A new invitation's rows. */
export async function insertInvitationLimits(
  tx: DbOrTx,
  organizationId: string,
  invitationId: string,
  access: LimitRows,
): Promise<void> {
  if (access.entities.length) {
    await tx
      .insert(invitationEntityLimits)
      .values(access.entities.map((e) => ({ organizationId, invitationId, entityId: e.id })))
  }
  if (access.projects.length) {
    await tx
      .insert(invitationProjectLimits)
      .values(access.projects.map((p) => ({ organizationId, invitationId, projectId: p.id })))
  }
}

type Invitation = { id: string; organizationId: string; invitedByUserId: string }

/**
 * The invitation's companies and projects become the member's, in the joining transaction.
 * Dropping an archived project would widen access (no projects left means all companies), so
 * joining is refused instead and the inviter sends a new invitation. The projects are locked
 * FOR SHARE, so an archive running alongside waits for the join or wins and refuses it.
 */
export async function copyInvitationLimits(
  tx: DbOrTx,
  invitation: Invitation,
  memberId: string,
): Promise<void> {
  const { organizationId } = invitation
  const entityRows = await tx
    .select({ entityId: invitationEntityLimits.entityId })
    .from(invitationEntityLimits)
    .where(
      and(
        eq(invitationEntityLimits.organizationId, organizationId),
        eq(invitationEntityLimits.invitationId, invitation.id),
      ),
    )
  if (entityRows.length) {
    await tx
      .insert(memberEntityLimits)
      .values(entityRows.map((l) => ({ organizationId, memberId, entityId: l.entityId })))
  }
  const projectRows = await tx
    .select({ projectId: invitationProjectLimits.projectId, archivedAt: projects.archivedAt })
    .from(invitationProjectLimits)
    .innerJoin(
      projects,
      and(
        eq(projects.organizationId, invitationProjectLimits.organizationId),
        eq(projects.id, invitationProjectLimits.projectId),
      ),
    )
    .where(
      and(
        eq(invitationProjectLimits.organizationId, organizationId),
        eq(invitationProjectLimits.invitationId, invitation.id),
      ),
    )
    .for('share', { of: projects })
  if (!projectRows.length) return
  if (projectRows.some((l) => l.archivedAt !== null)) {
    const [inviter] = await tx
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, invitation.invitedByUserId))
    throw conflict(
      'project_unavailable',
      `A project in this invitation has been archived. Ask ${inviter?.name ?? 'the person who invited you'} to send a new one.`,
    )
  }
  await tx
    .insert(memberProjectLimits)
    .values(projectRows.map((l) => ({ organizationId, memberId, projectId: l.projectId })))
}
