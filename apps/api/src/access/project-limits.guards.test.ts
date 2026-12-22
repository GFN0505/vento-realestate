import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { invitationProjectLimits, memberProjectLimits } from '@/db/schema'
import { type GuardName, isGuardViolation } from '@/lib/errors'
import { truncateGuardedTables, withRollback } from '@/test/db'
import { createInvitation, createMember, createProject } from '@/test/factories'
import { projectLimitsWorld } from './project-limits.test-world'

// The 0031 triggers: a project limit never names an archived project at insert, never moves, and
// survives TRUNCATE, even against a write that skips the services.

const attempt = (tx: DbOrTx, run: (inner: DbOrTx) => Promise<unknown>) =>
  tx.transaction(async (inner) => void (await run(inner))).catch((e: unknown) => e)

async function refused(tx: DbOrTx, guard: GuardName, run: (inner: DbOrTx) => Promise<unknown>) {
  expect(isGuardViolation(await attempt(tx, run), guard), guard).toBe(true)
}

describe('project limit guards', () => {
  it('refuses an archived project at insert, for members and invitations', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      const archived = await createProject(tx, w.org, {
        entityId: w.victoria.id,
        name: 'Victoria Gardens Phase 1',
        archived: true,
      })
      const { invitation } = await createInvitation(tx, w.org, { role: 'project_manager' })
      await refused(tx, 'project_limits_project_active', (inner) =>
        inner.insert(memberProjectLimits).values({
          organizationId: w.org.id,
          memberId: w.halima.member.id,
          projectId: archived.id,
        }),
      )
      await refused(tx, 'project_limits_project_active', (inner) =>
        inner.insert(invitationProjectLimits).values({
          organizationId: w.org.id,
          invitationId: invitation.id,
          projectId: archived.id,
        }),
      )
    }))

  it('never moves a limit to another project or person, but lets the writers replace it', () =>
    withRollback(async (tx) => {
      const w = await projectLimitsWorld(tx)
      const other = await createMember(tx, w.org, { role: 'sales' })
      const { invitation } = await createInvitation(tx, w.org, {
        role: 'project_manager',
        projectIds: [w.vg2.id],
      })
      const byMember = eq(memberProjectLimits.memberId, w.halima.member.id)
      await refused(tx, 'project_limits_fixed', (inner) =>
        inner.update(memberProjectLimits).set({ projectId: w.vg3.id }).where(byMember),
      )
      await refused(tx, 'project_limits_fixed', (inner) =>
        inner.update(memberProjectLimits).set({ memberId: other.member.id }).where(byMember),
      )
      await refused(tx, 'project_limits_fixed', (inner) =>
        inner
          .update(invitationProjectLimits)
          .set({ projectId: w.vg3.id })
          .where(eq(invitationProjectLimits.invitationId, invitation.id)),
      )
      await tx.delete(memberProjectLimits).where(byMember)
      expect(await tx.select().from(memberProjectLimits).where(byMember)).toEqual([])
    }))

  it('has a BEFORE TRUNCATE guard on both limit tables', () =>
    withRollback(async (tx) => {
      expect(await truncateGuardedTables(tx)).toEqual(
        expect.arrayContaining(['invitation_project_limits', 'member_project_limits']),
      )
    }))
})
