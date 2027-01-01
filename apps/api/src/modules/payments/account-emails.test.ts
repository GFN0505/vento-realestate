import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { createMember } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { shownChange } from './account-emails'
import { receiptsWorld } from './receipts.test-world'

// Three ways to get paid, B1: owners hear when a bank account buyers are told to pay into is
// added, changed in a field buyers see, or starts showing on letters (restored while shown too).
// Hidden accounts, and changes buyers never see, send nothing. Only the last four digits travel.

const T = { timeout: 60_000 }

const input = (entityId: string, o: { showOnLetters?: boolean; accountName?: string } = {}) => ({
  entityId,
  bankCode: '058',
  bankName: 'Guaranty Trust Bank',
  accountName: o.accountName ?? 'Victoria Gardens Dev. Ltd',
  accountNumber: '0234567891',
  currency: 'NGN' as const,
  showOnLetters: o.showOnLetters ?? true,
})

describe('owners emailed about bank details buyers see', T, () => {
  it('emails every owner of the company when a shown account is added, with the last four only', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const { client, mailer } = clientAs(tx, w.tunde.user)
      await client.finance.collectionAccounts.create(input(w.victoria.id))
      const [mail, ...more] = mailer.to(w.org.owner.email)
      expect(more).toEqual([])
      expect(mail?.tag).toBe('finance_alert')
      expect(mail?.subject).toBe(
        `${w.org.name}: bank details buyers see changed for Victoria Gardens Dev. Ltd`,
      )
      expect(mail?.text).toContain('Tunde Ola added Guaranty Trust Bank ··7891, shown on letters')
      expect(mail?.text).not.toContain('0234567891')
      expect(mailer.to(w.tunde.user.email)).toEqual([])
    }))

  it('sends nothing for a hidden account, and emails when Show on letters is turned on', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const { client, mailer } = clientAs(tx, w.tunde.user)
      const made = await client.finance.collectionAccounts.create(
        input(w.victoria.id, { showOnLetters: false }),
      )
      expect(mailer.messages).toEqual([])
      await client.finance.collectionAccounts.update({
        ...input(w.victoria.id),
        id: made.id,
        expectedVersion: made.version,
      })
      expect(mailer.to(w.org.owner.email)[0]?.text).toContain(
        'Tunde Ola started showing Guaranty Trust Bank ··7891 on letters',
      )
    }))

  it('names what changed, and is silent when it is hidden again', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const { client, mailer } = clientAs(tx, w.tunde.user)
      const made = await client.finance.collectionAccounts.create(input(w.victoria.id))
      const changed = await client.finance.collectionAccounts.update({
        ...input(w.victoria.id, { accountName: 'VGD Collections' }),
        id: made.id,
        expectedVersion: made.version,
      })
      const [, second] = mailer.to(w.org.owner.email)
      expect(second?.text).toContain('Account name: Victoria Gardens Dev. Ltd → VGD Collections')
      await client.finance.collectionAccounts.update({
        ...input(w.victoria.id, { accountName: 'VGD Collections', showOnLetters: false }),
        id: made.id,
        expectedVersion: changed.version,
      })
      expect(mailer.to(w.org.owner.email)).toHaveLength(2)
    }))

  it('emails on restoring a shown account, never an owner limited to another company', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const other = await createMember(tx, w.org, { role: 'owner', entityIds: [w.parkview.id] })
      const { client, mailer } = clientAs(tx, w.tunde.user)
      const made = await client.finance.collectionAccounts.create(input(w.victoria.id))
      const archived = await client.finance.collectionAccounts.archive({ id: made.id })
      expect(mailer.to(w.org.owner.email)).toHaveLength(1)
      // Edited while archived: on no document, so nothing yet (review 7).
      await client.finance.collectionAccounts.update({
        ...input(w.victoria.id, { accountName: 'VGD Collections' }),
        id: made.id,
        expectedVersion: archived.version,
      })
      expect(mailer.to(w.org.owner.email)).toHaveLength(1)
      await client.finance.collectionAccounts.restore({ id: made.id })
      expect(mailer.to(w.org.owner.email)).toHaveLength(2)
      expect(mailer.to(other.user.email)).toEqual([])
    }))
})

describe('shownChange', () => {
  const a = {
    bankName: 'Wema Bank',
    accountName: 'Collections',
    accountNumber: '0123456789',
    currency: 'NGN',
    showOnLetters: true,
  }
  it('is a change only in what buyers see', () => {
    expect(shownChange(null, a)).toBe('added')
    expect(shownChange(null, { ...a, showOnLetters: false })).toBeNull()
    expect(shownChange({ ...a, showOnLetters: false }, a)).toBe('shown')
    expect(shownChange(a, { ...a, accountNumber: '0123456780' })).toBe('changed')
    expect(shownChange(a, a)).toBeNull()
    expect(shownChange(a, { ...a, showOnLetters: false })).toBeNull()
    expect(shownChange(a, { ...a, accountName: 'New', archived: true })).toBeNull()
  })
})
