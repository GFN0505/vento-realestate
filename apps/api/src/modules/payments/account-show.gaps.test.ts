import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { approvalRequests, collectionAccounts } from '@/db/schema'
import { payWorld } from '@/modules/finance/paystack/money/pay.test-world'
import { loadStatement } from '@/modules/payments/statement/statement-snapshot'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createMember } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { ACTION, gtb, type ShowWorld, showWorld, WHY } from './account-show.test-world'
import { paymentInstructions, shownBankAccounts } from './payment-instructions'
import { reminderAccount } from './reminders/reminder-facts'

// B7 (decision 0098), the cases around the main path: every buyer-facing reader before and after
// the approval, restore (coordinator answer 3), what makes a request stale, cancel, roles,
// another organization, the emails per stage and the audit trail.

const T = { timeout: 120_000 }

/** Wema ··6789 as the sheet sends it back, with `o` changed. */
const wema = (w: ShowWorld, o: { accountName?: string; accountNumber?: string } = {}) => ({
  entityId: w.victoria.id,
  id: w.wema,
  expectedVersion: 1,
  bankCode: '035',
  bankName: 'Wema Bank',
  accountName: 'Collections',
  accountNumber: '0123456789',
  currency: 'NGN' as const,
  showOnLetters: true,
  reason: WHY,
  ...o,
})

const rowOf = async (w: ShowWorld, id: string, archived = false) => {
  const { items } = await w.as(w.tunde.user).client.finance.collectionAccounts.list({ archived })
  const row = items.find((a) => a.id === id)
  if (!row) throw new Error('no such account in the list')
  return row
}

const statusOf = async (w: ShowWorld, accountId: string) => (await w.request(accountId)).status

describe('what buyers are told while a change waits', T, () => {
  it('keeps the letter, statement and reminder on the old number until approved', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const sale = await w.offer('A-02', w.adaeze.id)
      await w
        .as(w.tunde.user)
        .client.finance.collectionAccounts.update(wema(w, { accountNumber: '0123456780' }))
      await w
        .as(w.tunde.user)
        .client.finance.collectionAccounts.create({ ...gtb(w.victoria.id), reason: WHY })

      const told = async (unit: string) => {
        const next = await w.offer(unit, w.adaeze.id, { listPrice: '98000000.00' })
        const doc = await tx.execute<{ n: string }>(sql`
          select jsonb_path_query_array(snapshot, '$.paymentInstructions.accounts[*].accountNumber')::text as n
          from sales_documents
          where organization_id = ${w.org.id} and subscription_id = ${next}`)
        const ctx = await w.ctxOf(w.tunde.user)
        const statement = (await loadStatement(ctx, sale, TODAY)).snapshot.paymentInstructions
        const reminder = await reminderAccount(
          tx,
          { organizationId: w.org.id, entityId: w.victoria.id, currency: 'NGN' },
          new Map(),
        )
        return {
          letter: JSON.parse(doc.rows[0]?.n ?? '[]'),
          statement: statement.accounts.map((a) => a.accountNumber),
          reminder: reminder?.accountNumber,
        }
      }

      expect(await told('C-01')).toEqual({
        letter: ['0123456789'],
        statement: ['0123456789'],
        reminder: '0123456789',
      })
      await w.approve(w.org.owner, (await w.request(w.wema)).id)
      expect(await told('C-02')).toEqual({
        letter: ['0123456780'],
        statement: ['0123456780'],
        reminder: '0123456780',
      })
    }))

  it('keeps the payment page on the old number until approved', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx, { page: true })
      const token = await w.tokenOf()
      const page = async () => (await w.app.request(`/pay/${token}`)).text()
      const client = clientAs(tx, w.tunde.user).client
      const { items } = await client.finance.collectionAccounts.list({})
      const account = items.find((a) => a.accountNumber === '0123456789')
      if (!account) throw new Error('no Wema')

      const asked = await client.finance.collectionAccounts.update({
        entityId: account.entityId,
        id: account.id,
        expectedVersion: account.version,
        bankCode: '035',
        bankName: 'Wema Bank',
        accountName: account.accountName,
        accountNumber: '0123456780',
        currency: 'NGN',
        showOnLetters: true,
        reason: WHY,
      })
      expect(asked.waiting?.change).toBe('changed')
      const waiting = await page()
      expect(waiting).toContain('0123456789')
      expect(waiting).not.toContain('0123456780')

      const request = await tx
        .select({ id: approvalRequests.id })
        .from(approvalRequests)
        .where(
          and(
            eq(approvalRequests.organizationId, w.org.id),
            eq(approvalRequests.actionKey, ACTION),
          ),
        )
      await clientAs(tx, w.org.owner).client.approvals.decide({
        requestId: request[0]?.id ?? '',
        decision: 'approve',
      })
      expect(await page()).toContain('0123456780')
    }))
})

// Coordinator answer 3 (2 Jan 2027): restoring an archived account that was shown on letters puts
// it back in front of buyers, so it needs the Owner. NOT BUILT YET: these fail until the fix.
// `reason` is passed alongside the id for the Why? the fix will need.
describe('restoring an archived account (coordinator answer 3)', T, () => {
  it('shows buyers nothing on Finance’s word alone when the account was shown', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const { client } = w.as(w.tunde.user)
      await client.finance.collectionAccounts.archive({ id: w.wema })
      // The fix may restore it hidden or ask for a Why? first: either way, nothing is shown.
      await client.finance.collectionAccounts.restore({ id: w.wema }).catch(() => null)
      expect(await w.buyersSee()).toEqual([])
    }))

  it('asks the Owner with a Why? and shows it once approved', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const { client } = w.as(w.tunde.user)
      await client.finance.collectionAccounts.archive({ id: w.wema })
      // Assumes the fix takes `reason` beside the id, as create and update do.
      const input = { id: w.wema, reason: WHY }
      await client.finance.collectionAccounts.restore(input)
      expect(await statusOf(w, w.wema)).toBe('pending')
      await w.approve(w.org.owner, (await w.request(w.wema)).id)
      expect(await w.buyersSee()).toEqual(['Wema Bank 0123456789'])
    }))

  it('is refused for a shown account when the Owner rule is deleted', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx, { rule: false })
      const { client } = w.as(w.tunde.user)
      await client.finance.collectionAccounts.archive({ id: w.wema })
      await expect(client.finance.collectionAccounts.restore({ id: w.wema })).rejects.toMatchObject(
        { data: { reason: 'no_rule' } },
      )
      expect(await w.buyersSee()).toEqual([])
    }))

  it('is instant for the only owner', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const { client } = w.as(w.org.owner)
      await client.finance.collectionAccounts.archive({ id: w.wema })
      await client.finance.collectionAccounts.restore({ id: w.wema })
      expect(await w.buyersSee()).toEqual(['Wema Bank 0123456789'])
    }))

  it('is instant for a hidden account', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const { client } = w.as(w.tunde.user)
      const hidden = await client.finance.collectionAccounts.create(
        gtb(w.victoria.id, { showOnLetters: false }),
      )
      await client.finance.collectionAccounts.archive({ id: hidden.id })
      const back = await client.finance.collectionAccounts.restore({ id: hidden.id })
      expect(back).toMatchObject({ archived: false, showOnLetters: false, waiting: null })
    }))
})

describe('a request the account has moved past', T, () => {
  it('is stale when another account took the number while it waited', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const { client } = w.as(w.tunde.user)
      await client.finance.collectionAccounts.update(wema(w, { accountNumber: '0123456780' }))
      await client.finance.collectionAccounts.create({
        ...gtb(w.victoria.id, { showOnLetters: false }),
        bankCode: '035',
        bankName: 'Wema Bank',
        accountNumber: '0123456780',
      })
      const request = await w.request(w.wema)
      await expect(w.approve(w.org.owner, request.id)).rejects.toMatchObject({
        data: { reason: 'approval_stale' },
      })
      expect(await statusOf(w, w.wema)).toBe('expired')
      expect(await w.buyersSee()).toEqual(['Wema Bank 0123456789'])
    }))

  it('is stale when a receipt froze the number while it waited', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const sale = await w.offer('A-02', w.adaeze.id)
      await w
        .as(w.tunde.user)
        .client.finance.collectionAccounts.update(wema(w, { accountNumber: '0123456780' }))
      await w.record(w.tunde.user, sale, '1000000.00')
      const request = await w.request(w.wema)
      await expect(w.approve(w.org.owner, request.id)).rejects.toMatchObject({
        data: { reason: 'approval_stale' },
      })
      expect(await w.buyersSee()).toEqual(['Wema Bank 0123456789'])
    }))

  it('still applies a new account name after a receipt, since the number stays', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const sale = await w.offer('A-02', w.adaeze.id)
      await w
        .as(w.tunde.user)
        .client.finance.collectionAccounts.update(wema(w, { accountName: 'VGD Deposits' }))
      await w.record(w.tunde.user, sale, '1000000.00')
      await w.approve(w.org.owner, (await w.request(w.wema)).id)
      expect(await rowOf(w, w.wema)).toMatchObject({ accountName: 'VGD Deposits' })
    }))

  it('changes nothing when the asker cancels it, and only the asker can', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const before = await rowOf(w, w.wema)
      const asked = await w
        .as(w.tunde.user)
        .client.finance.collectionAccounts.update(wema(w, { accountNumber: '0123456780' }))
      const requestId = asked.waiting?.requestId ?? ''
      await expect(
        w.as(w.org.owner).client.approvals.cancel({ id: requestId }),
      ).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      const { mailer, client } = w.as(w.tunde.user)
      await client.approvals.cancel({ id: requestId })
      expect(await rowOf(w, w.wema)).toEqual(before)
      expect(await statusOf(w, w.wema)).toBe('cancelled')
      expect(mailer.messages).toEqual([])
      await expect(w.approve(w.org.owner, requestId)).rejects.toMatchObject({
        data: { reason: expect.any(String) },
      })
      expect(await w.buyersSee()).toEqual(['Wema Bank 0123456789'])
    }))
})

describe('who can ask and decide', T, () => {
  it.each(['sales', 'viewer', 'hr', 'land_legal', 'project_manager'] as const)(
    'refuses %s adding or changing an account buyers see, saving nothing',
    (role) =>
      withRollback(async (tx) => {
        const w = await showWorld(tx)
        const member = await createMember(tx, w.org, { role })
        const { client } = w.as(member.user)
        await expect(
          client.finance.collectionAccounts.create({ ...gtb(w.victoria.id), reason: WHY }),
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(
          client.finance.collectionAccounts.update(wema(w, { accountNumber: '0123456780' })),
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(await w.buyersSee()).toEqual(['Wema Bank 0123456789'])
      }),
  )

  it.each(['finance', 'admin'] as const)('does not let %s approve under the Owner rule', (role) =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const other = await createMember(tx, w.org, { role })
      const made = await w
        .as(w.tunde.user)
        .client.finance.collectionAccounts.create({ ...gtb(w.victoria.id), reason: WHY })
      const request = await w.request(made.id)
      await expect(w.approve(other.user, request.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect(await statusOf(w, made.id)).toBe('pending')
    }),
  )

  it('refuses the owner when the only other owner covers another company, saving nothing', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      await createMember(tx, w.org, { role: 'owner', entityIds: [w.parkview.id] })
      const { client } = w.as(w.org.owner)
      await expect(
        client.finance.collectionAccounts.create({ ...gtb(w.victoria.id), reason: WHY }),
      ).rejects.toMatchObject({ data: { reason: 'no_approver' } })
      const { total } = await client.finance.collectionAccounts.list({ entityId: w.victoria.id })
      expect(total).toBe(3)
    }))

  it("hides another organization's request and account", () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const theirs = await showWorld(tx)
      const made = await w
        .as(w.tunde.user)
        .client.finance.collectionAccounts.create({ ...gtb(w.victoria.id), reason: WHY })
      const requestId = (await w.request(made.id)).id
      const stranger = theirs.as(theirs.org.owner).client
      const notFound = { code: 'NOT_FOUND' }
      await expect(stranger.approvals.get({ id: requestId })).rejects.toMatchObject(notFound)
      await expect(theirs.approve(theirs.org.owner, requestId)).rejects.toMatchObject(notFound)
      await expect(stranger.approvals.cancel({ id: requestId })).rejects.toMatchObject(notFound)
      await expect(
        theirs
          .as(theirs.tunde.user)
          .client.finance.collectionAccounts.update(wema(w, { accountNumber: '0123456780' })),
      ).rejects.toMatchObject(notFound)
      const listed = await theirs
        .as(theirs.tunde.user)
        .client.finance.collectionAccounts.list({ entityId: w.victoria.id })
      expect(listed.items).toEqual([])
      expect(
        await shownBankAccounts(tx, theirs.org.id, { entityId: w.victoria.id, currency: 'NGN' }),
      ).toEqual([])
      expect(await statusOf(w, made.id)).toBe('pending')
    }))
})

describe('emails and audit lines', T, () => {
  it('sends each owner one email when asked and one when approved', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const ada = await createMember(tx, w.org, { role: 'owner' })
      const asking = w.as(w.tunde.user)
      const made = await asking.client.finance.collectionAccounts.create({
        ...gtb(w.victoria.id),
        reason: WHY,
      })
      expect(asking.mailer.messages.map((m) => [m.to, m.tag]).sort()).toEqual(
        [
          [w.org.owner.email, 'approval'],
          [ada.user.email, 'approval'],
        ].sort(),
      )
      const deciding = w.as(w.org.owner)
      const requestId = (await w.request(made.id)).id
      await deciding.client.approvals.decide({ requestId, decision: 'approve' })
      expect(deciding.mailer.messages.map((m) => [m.to, m.tag]).sort()).toEqual(
        [
          [ada.user.email, 'finance_alert'],
          [w.tunde.user.email, 'approval'],
        ].sort(),
      )
      // Pressing approve again says it's done and mails nobody.
      const again = w.as(ada.user)
      await expect(
        again.client.approvals.decide({ requestId, decision: 'approve' }),
      ).rejects.toMatchObject({ code: 'CONFLICT' })
      expect(again.mailer.messages).toEqual([])
    }))

  it('tells only the asker about a decline, and audits the ask and the decision', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const made = await w
        .as(w.tunde.user)
        .client.finance.collectionAccounts.create({ ...gtb(w.victoria.id), reason: WHY })
      const owner = w.as(w.org.owner)
      await owner.client.approvals.decide({
        requestId: (await w.request(made.id)).id,
        decision: 'reject',
        comment: 'Not ours',
      })
      expect(owner.mailer.messages.map((m) => m.to)).toEqual([w.tunde.user.email])
      const trail = await w.audits(made.id)
      expect(trail.map((a) => a.action).sort()).toEqual(
        [
          'approval.rejected',
          'approval.requested',
          'finance.collection_account.change_requested',
          'finance.collection_account.created',
        ].sort(),
      )
      expect(JSON.stringify(trail)).not.toContain('0234567891')
    }))

  it('keeps the statement column map instant while a change waits', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const made = await w
        .as(w.tunde.user)
        .client.finance.collectionAccounts.create({ ...gtb(w.victoria.id), reason: WHY })
      await tx
        .update(collectionAccounts)
        .set({ statementMapping: { headings: {}, style: 'split' } })
        .where(eq(collectionAccounts.id, made.id))
      await w.approve(w.org.owner, (await w.request(made.id)).id)
      expect(await rowOf(w, made.id)).toMatchObject({ showOnLetters: true })
      const pay = await paymentInstructions(
        tx,
        { organizationId: w.org.id },
        { entityId: w.victoria.id, currency: 'NGN', number: 1 },
      )
      expect(pay.accounts.map((a) => a.accountNumber)).toEqual(['0123456789', '0234567891'])
    }))
})
