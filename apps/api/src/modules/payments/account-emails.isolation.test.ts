import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { createMember, createOrganization } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { showWorld, WHY } from './account-show.test-world'

// Three ways to get paid, B1: who never hears about a company's bank details, and changes that
// must send nothing. Since B7 Tunde's change waits for the Owner (the approval email is what the
// owners get); the organization's only owner changes it at once (B1's email).

const T = { timeout: 60_000 }

const input = (entityId: string, o: { accountName?: string; accountNumber?: string } = {}) => ({
  entityId,
  bankCode: '058',
  bankName: 'Guaranty Trust Bank',
  accountName: o.accountName ?? 'Victoria Gardens Dev. Ltd',
  accountNumber: o.accountNumber ?? '0234567891',
  currency: 'NGN' as const,
  showOnLetters: true,
})

describe('owner emails: isolation', T, () => {
  it('never reaches another organization’s owner, a removed owner or a non-owner', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const other = await createOrganization(tx)
      const gone = await createMember(tx, w.org, { role: 'owner' })
      await tx.execute(
        sql`update members set status = 'removed', removed_at = now() where id = ${gone.member.id}`,
      )
      const admin = await createMember(tx, w.org, { role: 'admin' })
      // An owner elsewhere who only sells here.
      const both = await createMember(tx, w.org, { role: 'sales', user: other.owner })
      const { client, mailer } = clientAs(tx, w.tunde.user, { activeOrganizationId: w.org.id })
      await client.finance.collectionAccounts.create({ ...input(w.victoria.id), reason: WHY })
      expect(mailer.messages.map((m) => m.to)).toEqual([w.org.owner.email])
      for (const e of [other.owner.email, gone.user.email, admin.user.email, both.user.email]) {
        expect(mailer.to(e)).toEqual([])
      }
    }))

  it('emails every owner of the company, one limited to it included', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const limited = await createMember(tx, w.org, { role: 'owner', entityIds: [w.victoria.id] })
      const { client, mailer } = clientAs(tx, w.tunde.user)
      await client.finance.collectionAccounts.create({ ...input(w.victoria.id), reason: WHY })
      expect(mailer.messages.map((m) => m.to).sort()).toEqual(
        [w.org.owner.email, limited.user.email].sort(),
      )
    }))

  it('sends nothing when another organization tries to change the account (NOT_FOUND)', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const other = await createOrganization(tx)
      const { client, mailer } = clientAs(tx, other.owner)
      await expect(
        client.finance.collectionAccounts.update({
          ...input(w.victoria.id, { accountName: 'Mine now' }),
          id: w.wema,
          expectedVersion: 1,
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect(mailer.messages).toEqual([])
    }))
})

describe('owner emails: what is said and when nothing is', T, () => {
  it('shows only the last four digits of the old and new account numbers', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const { client, mailer } = clientAs(tx, w.org.owner)
      const made = await client.finance.collectionAccounts.create(input(w.victoria.id))
      await client.finance.collectionAccounts.update({
        ...input(w.victoria.id, { accountNumber: '0999999999' }),
        id: made.id,
        expectedVersion: made.version,
      })
      const [, mail] = mailer.to(w.org.owner.email)
      expect(mail?.text).toContain('Account number: ··7891 → ··9999')
      for (const part of [mail?.subject, mail?.text, mail?.html]) {
        expect(part).not.toContain('0234567891')
        expect(part).not.toContain('0999999999')
      }
    }))

  it('escapes an account name in the email’s HTML', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const { client, mailer } = clientAs(tx, w.org.owner)
      const made = await client.finance.collectionAccounts.create(input(w.victoria.id))
      await client.finance.collectionAccounts.update({
        ...input(w.victoria.id, { accountName: '<a href=x>Pay</a>' }),
        id: made.id,
        expectedVersion: made.version,
      })
      expect(mailer.to(w.org.owner.email)[1]?.html).not.toContain('<a href=x>')
    }))

  it('sends nothing for a save that changes nothing, a stale save or a duplicate', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const { client, mailer } = clientAs(tx, w.org.owner)
      const made = await client.finance.collectionAccounts.create(input(w.victoria.id))
      const same = { ...input(w.victoria.id), id: made.id }
      await client.finance.collectionAccounts.update({ ...same, expectedVersion: made.version })
      await expect(
        client.finance.collectionAccounts.update({ ...same, expectedVersion: made.version }),
      ).rejects.toMatchObject({ code: 'CONFLICT' })
      await expect(
        client.finance.collectionAccounts.create(input(w.victoria.id)),
      ).rejects.toMatchObject({ code: 'CONFLICT' })
      // Restoring an account that was never archived is a no-op.
      await client.finance.collectionAccounts.restore({ id: made.id })
      expect(mailer.messages).toHaveLength(1)
    }))
})
