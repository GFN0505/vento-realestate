import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents } from '@/db/schema'
import { withRollback } from '@/test/db'
import { receiptsWorld } from './receipts.test-world'

// Company bank accounts (payments plan §4): one live number per company, number and bank frozen
// once a receipt names it, archive keeps it for history, the audit shows only the last four.

const zenith = (entityId: string) => ({
  entityId,
  bankCode: '057',
  bankName: 'Zenith Bank',
  accountName: 'Victoria Gardens Dev. Ltd – Collections',
  accountNumber: '1012345678',
  currency: 'NGN' as const,
  // Hidden: a shown account waits for the Owner (B7, account-show.approvals.test.ts).
  showOnLetters: false,
})

describe('company bank accounts', () => {
  it('adds, refuses a second live copy, archives and restores', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const { client } = w.client(w.tunde.user)
      const added = await client.finance.collectionAccounts.create(zenith(w.victoria.id))
      expect(added).toMatchObject({
        bankName: 'Zenith Bank',
        entityName: 'Victoria Gardens Dev. Ltd',
        inUse: false,
        archived: false,
        version: 1,
      })
      await expect(
        client.finance.collectionAccounts.create(zenith(w.victoria.id)),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'account_taken' } })
      // The same number at another company is a different account.
      await client.finance.collectionAccounts.create(zenith(w.parkview.id))
      await client.finance.collectionAccounts.archive({ id: added.id })
      expect(
        (await client.finance.collectionAccounts.list({})).items.map((a) => a.id),
      ).not.toContain(added.id)
      const restored = await client.finance.collectionAccounts.restore({ id: added.id })
      expect(restored.archived).toBe(false)
      const audits = await tx
        .select({
          before: auditEvents.before,
          after: auditEvents.after,
          label: auditEvents.targetLabel,
        })
        .from(auditEvents)
        .where(and(eq(auditEvents.organizationId, w.org.id), eq(auditEvents.targetId, added.id)))
      expect(JSON.stringify(audits)).not.toContain('1012345678')
    }))

  it('refuses a bad number for the bank kind', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const { client } = w.client(w.tunde.user)
      await expect(
        client.finance.collectionAccounts.create({
          ...zenith(w.victoria.id),
          accountNumber: '12345',
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      await expect(
        client.finance.collectionAccounts.create({
          ...zenith(w.victoria.id),
          bankCode: null,
          bankName: 'Barclays',
          accountNumber: 'gb-12',
          currency: 'GBP',
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    }))

  it('freezes the number, bank and currency once a receipt names the account', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      await w.record(w.tunde.user, sub, '1000000.00')
      const { client } = w.client(w.tunde.user)
      const [wema] = (await client.finance.collectionAccounts.list({})).items.filter(
        (a) => a.id === w.wema,
      )
      if (!wema) throw new Error('no wema')
      expect(wema.inUse).toBe(true)
      const base = {
        id: wema.id,
        expectedVersion: wema.version,
        entityId: wema.entityId,
        bankCode: wema.bankCode,
        bankName: wema.bankName,
        accountName: wema.accountName,
        accountNumber: wema.accountNumber ?? '',
        currency: wema.currency,
        showOnLetters: wema.showOnLetters,
      }
      await expect(
        client.finance.collectionAccounts.update({ ...base, accountNumber: '0123456780' }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'account_in_use' } })
      // The name on the account and whether letters show it can still change.
      const renamed = await client.finance.collectionAccounts.update({
        ...base,
        accountName: 'VGD Collections',
        showOnLetters: false,
      })
      expect(renamed).toMatchObject({ accountName: 'VGD Collections', version: 2 })
      await expect(
        client.finance.collectionAccounts.update({ ...base, accountName: 'Stale' }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'stale' } })
    }))
})
