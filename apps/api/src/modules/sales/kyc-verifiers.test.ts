import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { createEntity, createMember, createOrganization } from '@/test/factories'
import { otherVerifierExists } from './kyc-verifiers'

// "Someone else" who could verify (plan §2): Compliance edit and Sales view, active, not
// excluded, and covering the buyer's companies. Slice 2 has no sales, so companies come through
// the slice 3 seam; these call it with companies directly.

describe('otherVerifierExists', () => {
  it('counts an active member with Compliance edit and Sales view, other than the excluded', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const grace = await createMember(tx, org, { role: 'sales' })
      const ctx = { organizationId: org.id }
      // The owner can.
      expect(
        await otherVerifierExists(tx, ctx, { excludeUserIds: [grace.user.id], entityIds: [] }),
      ).toBe(true)
      expect(
        await otherVerifierExists(tx, ctx, {
          excludeUserIds: [grace.user.id, org.owner.id],
          entityIds: [],
        }),
      ).toBe(false)
      // Finance has Compliance view only; a viewer neither.
      await createMember(tx, org, { role: 'finance' })
      await createMember(tx, org, { role: 'viewer' })
      expect(
        await otherVerifierExists(tx, ctx, {
          excludeUserIds: [grace.user.id, org.owner.id],
          entityIds: [],
        }),
      ).toBe(false)
      await createMember(tx, org, { role: 'land_legal' })
      expect(
        await otherVerifierExists(tx, ctx, {
          excludeUserIds: [grace.user.id, org.owner.id],
          entityIds: [],
        }),
      ).toBe(true)
    }))

  it("doesn't count a member limited to another company than the buyer's sales", () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const parkview = await createEntity(tx, org)
      const lekki = await createEntity(tx, org, { name: 'Lekki Pearl Estates Ltd' })
      await createMember(tx, org, { role: 'land_legal', entityIds: [lekki.id] })
      const ctx = { organizationId: org.id }
      const excluded = [org.owner.id]
      expect(
        await otherVerifierExists(tx, ctx, { excludeUserIds: excluded, entityIds: [parkview.id] }),
      ).toBe(false)
      expect(
        await otherVerifierExists(tx, ctx, { excludeUserIds: excluded, entityIds: [lekki.id] }),
      ).toBe(true)
      expect(await otherVerifierExists(tx, ctx, { excludeUserIds: excluded, entityIds: [] })).toBe(
        true,
      )
    }))
})
