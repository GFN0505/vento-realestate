import { emptyPermissionSet } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { approvalRequests } from '@/db/schema'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createCustomRole,
  createMember,
  createOrganization,
  type TestOrg,
  type TestUser,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { countWaiting } from './approvals.service'
import { countWaitingByAction } from './waiting-by-action'

// Ask's approvals seam (plan ask-brick-1 §7): the same rule as the top bar's count, by action,
// and it never expires a request on read.

async function askRoleChange(tx: DbOrTx, org: TestOrg, maker: TestUser, name: string) {
  const role = await createCustomRole(tx, org, { name, permissions: { projects: ['view'] } })
  await createMember(tx, org, { role: 'viewer', roleId: role.id })
  const sent = await clientAs(tx, maker).client.roles.update({
    id: role.id,
    version: 1,
    permissions: { ...emptyPermissionSet(), projects: ['view', 'approve'] },
    requiresTwoStep: true,
    reason: 'Signs off site POs now',
  })
  if (sent.outcome?.ran !== false) throw new Error('expected a request')
  return sent.outcome.requestId
}

describe('countWaitingByAction', () => {
  it('adds up to countWaiting, for the approver and for the maker', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await seedDefaultRules(tx, org.id, org.ownerMemberId)
      const ope = await createMember(tx, org, { role: 'admin', name: 'Ope Martins' })
      await askRoleChange(tx, org, ope.user, 'Site engineer')
      await askRoleChange(tx, org, ope.user, 'Store keeper')
      for (const user of [org.owner, ope.user]) {
        const ctx = await contextFor(tx, user, org)
        const rows = await countWaitingByAction(tx, ctx)
        expect(rows.reduce((s, r) => s + r.count, 0)).toBe(await countWaiting(tx, ctx))
      }
      const owner = await contextFor(tx, org.owner, org)
      expect(await countWaitingByAction(tx, owner)).toEqual([
        { actionKey: 'access.role.update', label: expect.any(String), count: 2 },
      ])
      // The maker can't decide their own request.
      expect(await countWaitingByAction(tx, await contextFor(tx, ope.user, org))).toEqual([])
    }))

  it('leaves out a request past its 7 days without expiring it (no write)', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await seedDefaultRules(tx, org.id, org.ownerMemberId)
      const ope = await createMember(tx, org, { role: 'admin', name: 'Ope Martins' })
      const id = await askRoleChange(tx, org, ope.user, 'Site engineer')
      await tx
        .update(approvalRequests)
        .set({ expiresAt: sql`now() - interval '1 minute'` })
        .where(eq(approvalRequests.id, id))
      const owner = await contextFor(tx, org.owner, org)
      expect(await countWaitingByAction(tx, owner)).toEqual([])
      const [row] = await tx
        .select({ status: approvalRequests.status })
        .from(approvalRequests)
        .where(eq(approvalRequests.id, id))
      expect(row?.status).toBe('pending')
    }))
})
