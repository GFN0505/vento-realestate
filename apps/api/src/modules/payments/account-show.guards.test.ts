import { approvalSummary } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { members, roles } from '@/db/schema'
import { isGuardViolation } from '@/lib/errors'
import { withRollback } from '@/test/db'
import { gtb, type ShowWorld, showWorld, WHY } from './account-show.test-world'
import { closeShownWrite, openShownWrite } from './accounts-rows'

// B7 review fixes (decision 0098): what buyers last saw (security M1), the database guard (L3),
// the only-owner path only for an owner (L1), and the Owner's card and emails (U2–U4).

const T = { timeout: 120_000 }

type Patch = { expectedVersion: number; showOnLetters?: boolean; accountNumber?: string }

const wema = (w: ShowWorld, o: Patch) => ({
  entityId: w.victoria.id,
  id: w.wema,
  bankCode: '035',
  bankName: 'Wema Bank',
  accountName: 'Collections',
  accountNumber: '0123456789',
  currency: 'NGN' as const,
  showOnLetters: true,
  reason: WHY,
  ...o,
})

describe('showing an account again (security M1)', T, () => {
  it('compares with what buyers last saw, not the hidden edits', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const { client } = w.as(w.tunde.user)
      const off = await client.finance.collectionAccounts.update(
        wema(w, { expectedVersion: 1, showOnLetters: false }),
      )
      const edited = await client.finance.collectionAccounts.update(
        wema(w, {
          expectedVersion: off.version,
          showOnLetters: false,
          accountNumber: '0123456780',
        }),
      )
      const asked = await client.finance.collectionAccounts.update(
        wema(w, { expectedVersion: edited.version, accountNumber: '0123456780' }),
      )
      expect(asked.waiting?.change).toBe('shown')
      const summary = approvalSummary.parse((await w.request(w.wema)).summary)
      expect(summary.changes).toContainEqual(
        expect.objectContaining({
          field: 'Account number',
          before: '0123456789',
          after: '0123456780',
        }),
      )
      expect(summary.note).toMatch(
        /^The number changed since this account last showed on letters on /,
      )
      expect(await w.buyersSee()).toEqual([])
    }))
})

describe('the database guard (security L3)', T, () => {
  const refused = async (run: () => Promise<unknown>) => {
    const error = await run().catch((e: unknown) => e)
    return isGuardViolation(error, 'collection_accounts_shown_guard')
  }

  it('refuses a raw change to a shown account or showing a hidden one', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const hidden = await w
        .as(w.tunde.user)
        .client.finance.collectionAccounts.create(gtb(w.victoria.id, { showOnLetters: false }))
      const inSavepoint = (q: ReturnType<typeof sql>) => () => tx.transaction((sp) => sp.execute(q))
      expect(
        await refused(
          inSavepoint(sql`update collection_accounts set account_number = '0123456780'
            where id = ${w.wema}`),
        ),
      ).toBe(true)
      expect(
        await refused(
          inSavepoint(sql`update collection_accounts set show_on_letters = true
            where id = ${hidden.id}`),
        ),
      ).toBe(true)
      // Turning it off, and the statement's column map, stay instant.
      expect(
        await refused(
          inSavepoint(sql`update collection_accounts set statement_mapping = '{}'::jsonb
            where id = ${w.wema}`),
        ),
      ).toBe(false)
      expect(await w.buyersSee()).toEqual(['Wema Bank 0123456789'])
    }))

  it('lets the transaction that names the account through, for that account only', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      await tx.transaction(async (sp) => {
        await openShownWrite(sp, w.wema)
        await sp.execute(sql`update collection_accounts set account_name = 'VGD Collections'
          where id = ${w.wema}`)
        await closeShownWrite(sp)
      })
      const error = await tx
        .transaction((sp) =>
          sp.execute(
            sql`update collection_accounts set account_name = 'Again' where id = ${w.wema}`,
          ),
        )
        .catch((e: unknown) => e)
      expect(isGuardViolation(error, 'collection_accounts_shown_guard')).toBe(true)
      const [row] = (
        await tx.execute<{ name: string; last: string }>(sql`
          select account_name as name, last_shown_account_name as last
          from collection_accounts where id = ${w.wema}`)
      ).rows
      expect(row).toEqual({ name: 'VGD Collections', last: 'VGD Collections' })
    }))
})

describe('going ahead with nobody to approve (security L1)', T, () => {
  it('refuses someone who isn’t an owner, even with no active owner left', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      await tx
        .update(members)
        .set({ status: 'removed', removedAt: new Date() })
        .where(
          and(
            eq(members.organizationId, w.org.id),
            eq(members.userId, w.org.owner.id),
            sql`${members.roleId} in (select id from ${roles} where ${roles.key} = 'owner')`,
          ),
        )
      await expect(
        w
          .as(w.tunde.user)
          .client.finance.collectionAccounts.create({ ...gtb(w.victoria.id), reason: WHY }),
      ).rejects.toMatchObject({ data: { reason: 'no_approver' } })
      expect(await w.buyersSee()).toEqual(['Wema Bank 0123456789'])
    }))
})

describe("the Owner's card and emails (review U2–U4)", T, () => {
  it('carries the account to pay into, the confirm and the rejection words', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const made = await w
        .as(w.tunde.user)
        .client.finance.collectionAccounts.create({ ...gtb(w.victoria.id), reason: WHY })
      const request = await w.request(made.id)
      expect(request.summary).toMatchObject({
        payInto: {
          bankName: 'Guaranty Trust Bank',
          accountNumber: '0234567891',
          accountName: 'Victoria Gardens Dev. Ltd',
          currency: 'NGN',
        },
        confirm: {
          title: 'Change where buyers pay Victoria Gardens Dev. Ltd?',
          body: 'Buyers will be told to pay into Guaranty Trust Bank 0234567891 · Victoria Gardens Dev. Ltd · NGN.',
          label: 'Approve and show on letters',
        },
        rejectedNote: 'The account is saved but stays off letters.',
      })
      const owner = w.as(w.org.owner)
      await owner.client.approvals.decide({
        requestId: request.id,
        decision: 'reject',
        comment: 'Not ours',
      })
      expect(owner.mailer.to(w.tunde.user.email)[0]?.text).toContain(
        'rejected your request. The account is saved but stays off letters.',
      )
    }))
})
