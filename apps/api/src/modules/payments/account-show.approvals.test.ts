import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { expireDue } from '@/approvals/engine'
import { loadRules } from '@/approvals/rules'
import { approvalRequests, auditEvents, collectionAccounts } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createMember } from '@/test/factories'
import { ACTION, gtb, showWorld, WHY } from './account-show.test-world'

// `finance.bank_account.show` (three ways to get paid B7, decision 0098, owner 1 Jan 2027): a
// bank account buyers would see changes only once the Owner approves. Refused with no rule, never
// the asker, a sole owner at once; nothing buyers see moves while it waits; the approval writes
// exactly what the Owner saw; decline and expiry leave things as they were; turning *Show on
// letters* off and a hidden account's edits stay instant.

const T = { timeout: 60_000 }

describe('finance.bank_account.show', T, () => {
  it('is added to every organization by 0141 once, audited', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx, { rule: false })
      const file = readFileSync(
        resolve(import.meta.dirname, '../../../drizzle/0141_bank_account_approval.sql'),
        'utf8',
      )
      await tx.execute(sql.raw(file))
      await tx.execute(sql.raw(file))
      const rules = await loadRules(tx, w.org.id, ACTION)
      expect(rules.map((r) => [r.entities, r.steps.map((s) => s.map((x) => x.name))])).toEqual([
        ['all', [['Owner']]],
      ])
      const events = await tx
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'approval_rule.created'),
          ),
        )
      expect(events.filter((e) => JSON.stringify(e.metadata).includes('0141'))).toHaveLength(1)
    }))

  it('refuses a shown account with no rule and saves nothing, but adds a hidden one', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx, { rule: false })
      const { client } = w.as(w.tunde.user)
      await expect(
        client.finance.collectionAccounts.create({ ...gtb(w.victoria.id), reason: WHY }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'no_rule' } })
      const hidden = await client.finance.collectionAccounts.create(
        gtb(w.victoria.id, { showOnLetters: false }),
      )
      expect(hidden).toMatchObject({ showOnLetters: false, waiting: null })
      expect(hidden.notice).toBeUndefined()
      expect(await w.buyersSee()).toEqual(['Wema Bank 0123456789'])
    }))

  it('adds a shown account hidden until the Owner approves, then shows exactly it', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const { client, mailer } = w.as(w.tunde.user)
      await expect(
        client.finance.collectionAccounts.create(gtb(w.victoria.id)),
      ).rejects.toMatchObject({ data: { reason: 'reason_required' } })
      const made = await client.finance.collectionAccounts.create({
        ...gtb(w.victoria.id),
        reason: WHY,
      })
      expect(made).toMatchObject({
        showOnLetters: false,
        waiting: {
          change: 'added',
          waitingFor: 'Owner',
          isOwn: true,
          proposed: { bankName: 'Guaranty Trust Bank', accountNumber: '0234567891' },
        },
      })
      expect(made.notice).toMatch(/for approval$/)
      expect(await w.buyersSee()).toEqual(['Wema Bank 0123456789'])
      // The Owner's approval email has the last four only; no "changed" email yet.
      const [ask, ...more] = mailer.to(w.org.owner.email)
      expect(more).toEqual([])
      expect(ask?.subject).toContain('Approval needed: Show a new bank account on letters')
      expect(ask?.text).toContain('Account number: ··7891')
      expect(ask?.text).not.toContain('— →')
      expect(ask?.text).toContain(
        'Once approved, buyers are told to pay into Guaranty Trust Bank ··7891 · Victoria Gardens Dev. Ltd · NGN.',
      )
      expect(ask?.text).not.toContain('0234567891')
      const request = await w.request(made.id)
      expect(request.summary).toMatchObject({
        changes: expect.arrayContaining([
          expect.objectContaining({ field: 'Account number', after: '0234567891' }),
        ]),
      })

      const owner = w.as(w.org.owner)
      await owner.client.approvals.decide({ requestId: request.id, decision: 'approve' })
      expect(await w.buyersSee()).toEqual([
        'Wema Bank 0123456789',
        'Guaranty Trust Bank 0234567891',
      ])
      const updated = (await w.audits(made.id)).find(
        (a) => a.action === 'finance.collection_account.updated',
      )
      expect(updated?.metadata).toMatchObject({
        change: 'added',
        approvalRequestId: request.id,
        approvedBy: [{ name: w.org.owner.name, position: 1 }],
      })
      expect(JSON.stringify(await w.audits(made.id))).not.toContain('0234567891')
      // Tunde hears through the decision; the owner who approved it needs no more mail.
      expect(owner.mailer.to(w.tunde.user.email).map((m) => m.subject)).toEqual([
        expect.stringMatching(/^Approved: Show a new bank account/),
      ])
      expect(owner.mailer.to(w.org.owner.email)).toEqual([])
    }))

  it("keeps a shown account's old details until approved, and applies only what was shown", () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const { client } = w.as(w.tunde.user)
      const before = (await client.finance.collectionAccounts.list({})).items.find(
        (a) => a.id === w.wema,
      )
      if (!before) throw new Error('no Wema')
      const asked = await client.finance.collectionAccounts.update({
        entityId: w.victoria.id,
        id: w.wema,
        expectedVersion: before.version,
        bankCode: '035',
        bankName: 'Wema Bank',
        accountName: 'Collections',
        accountNumber: '0123456780',
        currency: 'NGN',
        showOnLetters: true,
        reason: WHY,
      })
      expect(asked).toMatchObject({
        accountNumber: '0123456789',
        version: before.version,
        waiting: { change: 'changed', proposed: { accountNumber: '0123456780' } },
      })
      expect(await w.buyersSee()).toEqual(['Wema Bank 0123456789'])
      const request = await w.request(w.wema)
      expect(request.summary).toMatchObject({
        title: 'Change the bank details buyers see · Victoria Gardens Dev. Ltd',
        changes: [{ field: 'Account number', before: '0123456789', after: '0123456780' }],
      })
      // A second change while one waits is refused.
      await expect(
        client.finance.collectionAccounts.update({
          entityId: w.victoria.id,
          id: w.wema,
          expectedVersion: before.version,
          bankCode: '035',
          bankName: 'Wema Bank',
          accountName: 'Another name',
          accountNumber: '0123456789',
          currency: 'NGN',
          showOnLetters: true,
          reason: WHY,
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'approval_pending' } })
      // The statement import's settings are instant and don't make the request stale.
      await tx
        .update(collectionAccounts)
        .set({ statementMapping: { headings: {}, style: 'split' } })
        .where(eq(collectionAccounts.id, w.wema))
      await w.approve(w.org.owner, request.id)
      expect(await w.buyersSee()).toEqual(['Wema Bank 0123456780'])
    }))

  it('never lets the asker approve, and approves nothing changed since it was asked', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const second = await createMember(tx, w.org, { role: 'owner', name: 'Ada Eze' })
      // The organization's owner asks: another owner approves, never them.
      const { client } = w.as(w.org.owner)
      const made = await client.finance.collectionAccounts.create({
        ...gtb(w.victoria.id),
        reason: WHY,
      })
      const request = await w.request(made.id)
      await expect(w.approve(w.org.owner, request.id)).rejects.toMatchObject({
        code: 'FORBIDDEN',
        data: { reason: 'own_request' },
      })
      // Changed meanwhile behind the service (a version bump): the approval is stale.
      await tx.execute(sql`update collection_accounts set version = version + 1
        where id = ${made.id}`)
      await expect(w.approve(second.user, request.id)).rejects.toMatchObject({
        data: { reason: 'approval_stale' },
      })
      const [ended] = await tx
        .select({ status: approvalRequests.status })
        .from(approvalRequests)
        .where(eq(approvalRequests.id, request.id))
      expect(ended?.status).toBe('expired')
      expect(await w.buyersSee()).toEqual(['Wema Bank 0123456789'])
    }))

  it('lets the only owner add a shown account at once, audited as such', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const { client, mailer } = w.as(w.org.owner)
      const made = await client.finance.collectionAccounts.create(gtb(w.victoria.id))
      expect(made).toMatchObject({ showOnLetters: true, waiting: null })
      const updated = (await w.audits(made.id)).find(
        (a) => a.action === 'finance.collection_account.updated',
      )
      expect(updated?.metadata).toMatchObject({ noApprover: true, change: 'added' })
      expect(mailer.to(w.org.owner.email)[0]?.subject).toContain('bank details buyers see changed')
    }))

  it('leaves things as they were when declined or expired', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const { client } = w.as(w.tunde.user)
      const hidden = await client.finance.collectionAccounts.create(
        gtb(w.victoria.id, { showOnLetters: false }),
      )
      const turnOn = () =>
        client.finance.collectionAccounts.update({
          ...gtb(w.victoria.id),
          id: hidden.id,
          expectedVersion: hidden.version,
          reason: WHY,
        })
      expect((await turnOn()).waiting?.change).toBe('shown')
      await w.reject(w.org.owner, (await w.request(hidden.id)).id)
      expect((await turnOn()).waiting?.change).toBe('shown')
      await expireDue(tx, new Date(Date.now() + 8 * 86_400_000), w.org.id)
      const [row] = (await client.finance.collectionAccounts.list({})).items.filter(
        (a) => a.id === hidden.id,
      )
      expect(row).toMatchObject({ showOnLetters: false, waiting: null, version: hidden.version })
      expect(await w.buyersSee()).toEqual(['Wema Bank 0123456789'])
    }))

  it('turns Show on letters off at once and ends the waiting change', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const { client, mailer } = w.as(w.tunde.user)
      const wema = { ...gtb(w.victoria.id), bankCode: '035', bankName: 'Wema Bank' }
      const asked = await client.finance.collectionAccounts.update({
        ...wema,
        accountName: 'Collections',
        accountNumber: '0123456780',
        id: w.wema,
        expectedVersion: 1,
        reason: WHY,
      })
      const request = await w.request(w.wema)
      mailer.messages.length = 0
      const off = await client.finance.collectionAccounts.update({
        ...wema,
        accountName: 'Collections',
        accountNumber: '0123456789',
        showOnLetters: false,
        id: w.wema,
        expectedVersion: asked.version,
      })
      expect(off).toMatchObject({ showOnLetters: false, waiting: null })
      // Victoria's last naira account off letters: the owners are told at once (security M2).
      expect(mailer.messages.map((m) => [m.to, m.subject])).toEqual([
        [w.org.owner.email, expect.stringContaining('see no bank account now')],
      ])
      expect(mailer.messages[0]?.text).toContain('stopped showing Wema Bank ··6789 on letters')
      mailer.messages.length = 0
      expect(await w.buyersSee()).toEqual([])
      const [ended] = await tx
        .select({ status: approvalRequests.status })
        .from(approvalRequests)
        .where(eq(approvalRequests.id, request.id))
      expect(ended?.status).toBe('cancelled')
      // Hidden: its edits are instant too.
      const edited = await client.finance.collectionAccounts.update({
        ...wema,
        accountName: 'VGD Collections',
        accountNumber: '0123456789',
        showOnLetters: false,
        id: w.wema,
        expectedVersion: off.version,
      })
      expect(edited).toMatchObject({ accountName: 'VGD Collections', waiting: null })
    }))

  it('ends a waiting change on archive and refuses edits while archived', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const { client } = w.as(w.tunde.user)
      const made = await client.finance.collectionAccounts.create({
        ...gtb(w.victoria.id),
        reason: WHY,
      })
      const archived = await client.finance.collectionAccounts.archive({ id: made.id })
      expect(archived.waiting).toBeNull()
      expect((await w.request(made.id)).status).toBe('cancelled')
      await expect(
        client.finance.collectionAccounts.update({
          ...gtb(w.victoria.id, { showOnLetters: false }),
          id: made.id,
          expectedVersion: archived.version,
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'account_archived' } })
    }))

  it('asks only owners who cover the company, and a member limited to another gets NOT_FOUND', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const parkviewOwner = await createMember(tx, w.org, {
        role: 'owner',
        entityIds: [w.parkview.id],
      })
      const parkviewFinance = await createMember(tx, w.org, {
        role: 'finance',
        entityIds: [w.parkview.id],
      })
      const { client, mailer } = w.as(w.tunde.user)
      const made = await client.finance.collectionAccounts.create({
        ...gtb(w.victoria.id),
        reason: WHY,
      })
      expect(mailer.to(parkviewOwner.user.email)).toEqual([])
      const request = await w.request(made.id)
      await expect(w.approve(parkviewOwner.user, request.id)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      const theirs = w.as(parkviewFinance.user).client
      await expect(
        theirs.approvals.preview({
          actionKey: ACTION,
          subject: { type: 'collection_account', id: made.id },
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(
        theirs.finance.collectionAccounts.create({ ...gtb(w.victoria.id), reason: WHY }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('previews the Owner for an account not added yet and for a shown one', () =>
    withRollback(async (tx) => {
      const w = await showWorld(tx)
      const { client } = w.as(w.tunde.user)
      const add = await client.approvals.preview({
        actionKey: ACTION,
        subject: { type: 'collection_account_company', id: w.victoria.id },
        entityId: w.victoria.id,
      })
      expect(add).toMatchObject({ needed: true, chain: expect.stringContaining('Owner') })
      const made = await client.finance.collectionAccounts.create({
        ...gtb(w.victoria.id),
        reason: WHY,
      })
      const edit = await client.approvals.preview({
        actionKey: ACTION,
        subject: { type: 'collection_account', id: made.id },
      })
      expect(edit).toMatchObject({ needed: true, pendingRequestId: expect.any(String) })
    }))
})
