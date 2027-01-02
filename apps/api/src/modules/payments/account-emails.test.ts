import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { createMember } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { shownChange } from './account-emails'
import { gtb, showWorld, WHY } from './account-show.test-world'

// Three ways to get paid, B1: owners hear when a bank account buyers are told to pay into is
// added, changed in a field buyers see, or starts showing on letters (restored while shown too).
// Hidden accounts, and changes buyers never see, send nothing. Only the last four digits travel.
// B7 (decision 0098): such a change waits for the Owner, so each owner hears once per stage:
// asked (the approval email, or "waiting" for an owner it doesn't reach, the asker included),
// approved (the other owners; the asker has the decision's email), or done at once (the only
// owner).

const T = { timeout: 60_000 }

const input = (entityId: string, o: { showOnLetters?: boolean; accountName?: string } = {}) => ({
  ...gtb(entityId, { showOnLetters: o.showOnLetters }),
  accountName: o.accountName ?? 'Victoria Gardens Dev. Ltd',
})

describe('owners emailed about bank details buyers see', T, () => {
  it('emails the only owner once when they add a shown account at once, last four only', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const { client, mailer } = clientAs(tx, w.org.owner)
      await client.finance.collectionAccounts.create(input(w.victoria.id))
      const [mail, ...more] = mailer.to(w.org.owner.email)
      expect(more).toEqual([])
      expect(mail?.tag).toBe('finance_alert')
      expect(mail?.subject).toBe(
        `${w.org.name}: bank details buyers see changed for Victoria Gardens Dev. Ltd`,
      )
      expect(mail?.text).toContain(
        `${w.org.owner.name} added Guaranty Trust Bank ··7891, shown on letters`,
      )
      expect(mail?.text).not.toContain('0234567891')
    }))

  it('sends the Owner only the approval email when Finance asks, nothing to Finance', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const { client, mailer } = clientAs(tx, w.tunde.user)
      await client.finance.collectionAccounts.create({ ...input(w.victoria.id), reason: WHY })
      expect(mailer.messages.map((m) => [m.to, m.tag])).toEqual([[w.org.owner.email, 'approval']])
    }))

  it('tells the asking owner it waits, and after approval only the owners who had no part', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const ada = await createMember(tx, w.org, { role: 'owner', name: 'Ada Eze' })
      const { client, mailer } = clientAs(tx, ada.user)
      const made = await client.finance.collectionAccounts.create({
        ...input(w.victoria.id),
        reason: WHY,
      })
      // Ada asked, so no approval email reaches her: "waiting" does (a stolen session shows).
      const [waiting, ...more] = mailer.to(ada.user.email)
      expect(more).toEqual([])
      expect(waiting?.subject).toContain('waiting for approval')
      expect(waiting?.text).toContain('Ada Eze asked to add Guaranty Trust Bank ··7891 to letters')
      expect(waiting?.text).toContain("Buyers keep seeing the current details until it's approved.")
      expect(mailer.to(w.org.owner.email).map((m) => m.tag)).toEqual(['approval'])

      const third = await createMember(tx, w.org, { role: 'owner', name: 'Bayo Lawal' })
      const request = await w.request(made.id)
      const decided = clientAs(tx, w.org.owner)
      await decided.client.approvals.decide({ requestId: request.id, decision: 'approve' })
      expect(decided.mailer.to(w.org.owner.email)).toEqual([])
      expect(decided.mailer.to(ada.user.email).map((m) => m.tag)).toEqual(['approval'])
      expect(decided.mailer.to(third.user.email)[0]?.text).toContain(
        `${w.org.owner.name} approved it: Ada Eze added Guaranty Trust Bank ··7891`,
      )
    }))

  it('sends nothing for a hidden account, and names what changed for the only owner', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const { client, mailer } = clientAs(tx, w.org.owner)
      const made = await client.finance.collectionAccounts.create(
        input(w.victoria.id, { showOnLetters: false }),
      )
      expect(mailer.messages).toEqual([])
      const shown = await client.finance.collectionAccounts.update({
        ...input(w.victoria.id),
        id: made.id,
        expectedVersion: made.version,
      })
      expect(mailer.to(w.org.owner.email)[0]?.text).toContain(
        `${w.org.owner.name} started showing Guaranty Trust Bank ··7891 on letters`,
      )
      const changed = await client.finance.collectionAccounts.update({
        ...input(w.victoria.id, { accountName: 'VGD Collections' }),
        id: made.id,
        expectedVersion: shown.version,
      })
      expect(mailer.to(w.org.owner.email)[1]?.text).toContain(
        'Account name: Victoria Gardens Dev. Ltd → VGD Collections',
      )
      await client.finance.collectionAccounts.update({
        ...input(w.victoria.id, { accountName: 'VGD Collections', showOnLetters: false }),
        id: made.id,
        expectedVersion: changed.version,
      })
      expect(mailer.to(w.org.owner.email)).toHaveLength(2)
    }))

  it('tells owners when a company stops showing any account, and asks again on restore', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const other = await createMember(tx, w.org, { role: 'owner', entityIds: [w.parkview.id] })
      const { client, mailer } = clientAs(tx, w.tunde.user)
      await client.finance.collectionAccounts.archive({ id: w.wema })
      // Victoria's only naira account: owners hear buyers see none now (security M2).
      expect(mailer.to(w.org.owner.email)[0]?.text).toContain(
        'Tunde Ola stopped showing Wema Bank ··6789 on letters',
      )
      mailer.messages.length = 0
      // Restoring it asks the Owner (answer 3): the approval email, no "changed" email yet.
      await client.finance.collectionAccounts.restore({ id: w.wema, reason: WHY })
      const [ask, ...more] = mailer.to(w.org.owner.email)
      expect(more).toEqual([])
      expect(ask?.subject).toContain('Approval needed: Restore a bank account to letters')
      expect(mailer.to(other.user.email)).toEqual([])
    }))

  it('says so when a changed number ends in the same four digits (security L2)', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const { client, mailer } = clientAs(tx, w.tunde.user)
      await client.finance.collectionAccounts.update({
        entityId: w.victoria.id,
        id: w.wema,
        expectedVersion: 1,
        bankCode: '035',
        bankName: 'Wema Bank',
        accountName: 'Collections',
        accountNumber: '0123406789',
        currency: 'NGN',
        showOnLetters: true,
        reason: WHY,
      })
      expect(mailer.to(w.org.owner.email)[0]?.text).toContain(
        'Account number: ··6789 → changed (ends 6789 both times — check it in the app)',
      )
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
    expect(shownChange(a, { ...a, accountName: ' Collections ' })).toBeNull()
    expect(shownChange(a, { ...a, showOnLetters: false })).toBeNull()
    expect(shownChange(a, { ...a, accountName: 'New', archived: true })).toBeNull()
  })
})
