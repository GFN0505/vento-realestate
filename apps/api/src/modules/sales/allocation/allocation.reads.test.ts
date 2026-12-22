import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { contacts, salesDocuments, unitAllocations } from '@/db/schema'
import { withRollback } from '@/test/db'
import { type AllocationWorld, allocationWorld, TO_FIFTY } from './allocation.test-world'

const reissueAs = async (w: AllocationWorld) =>
  w.as(w.grace.user).client.sales.subscriptions.reissueAllocation({
    id: w.sub,
    expectedVersion: await w.version(),
    reason: 'Address corrected',
    emailLetter: false,
  })

// The reads slice 6 changes (plan §5): the detail's allocation block and `can`, the list's chip
// and "Allocated", the letter procedures by kind, Reissue, and a reversal after allocation.

describe('the subscription detail on allocation', () => {
  it('gives the reason while not ready, and offers Allocate once ready (Sales edit only)', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      expect((await w.detail()).allocation).toMatchObject({
        state: 'not_ready',
        reason: 'below_threshold',
        reasonText: '30% paid · allocation from 50%',
        clearedPercentPaid: 30,
        thresholdPercent: 50,
      })
      await w.pay(TO_FIFTY)
      const ready = await w.detail()
      expect(ready.allocation).toMatchObject({ state: 'ready', reason: null, reasonText: null })
      expect(ready.can).toMatchObject({ allocate: true, reissueAllocation: false })
      expect((await w.detail(w.viewer.user)).can.allocate).toBe(false)
    }))

  it('reads an offer as not applicable', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      const offer = await w.offer('A-03', w.chidi.id)
      expect((await w.detail(w.grace.user, offer)).allocation.state).toBe('not_applicable')
    }))

  it('keeps the letters of offer and the allocation letters apart, each with its own actions', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      await w.pay(TO_FIFTY)
      const out = await w.allocate()
      const d = out.subscription
      expect(d.letters.map((l) => [l.kind, l.number])).toEqual([['letter_of_offer', 'LO-0001']])
      expect(d.allocationLetters.map((l) => [l.kind, l.number])).toEqual([
        ['allocation_letter', 'AL-0001'],
      ])
      expect(d.can).toMatchObject({
        shareAllocationLetter: true,
        emailAllocationLetter: true,
        reissueAllocation: true,
        allocate: false,
      })
    }))
})

describe('the subscriptions list on allocation', () => {
  it('lists a ready sale under Ready to allocate, then shows it Allocated', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      const list = (chip?: 'ready_to_allocate') =>
        w.as(w.grace.user).client.sales.subscriptions.list({ chip })
      expect((await list('ready_to_allocate')).items).toEqual([])
      await w.pay(TO_FIFTY)
      expect((await list('ready_to_allocate')).items.map((r) => r.id)).toEqual([w.sub])
      await w.allocate({ emailLetter: false })
      expect((await list('ready_to_allocate')).total).toBe(0)
      const row = (await list()).items.find((r) => r.id === w.sub)
      expect(row).toMatchObject({ status: 'active', allocated: true })
    }))
})

describe('letters by kind', () => {
  it('links and emails the allocation letter by kind; NOT_FOUND for a kind the sale lacks', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      const grace = w.as(w.grace.user).client.sales.subscriptions
      await expect(
        grace.letterLink({ id: w.sub, kind: 'allocation_letter' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await w.pay(TO_FIFTY)
      await w.allocate({ emailLetter: false })
      const link = await grace.letterLink({ id: w.sub, kind: 'allocation_letter', share: true })
      expect(link.fileName).toBe('AL-0001.pdf')
      expect((await grace.letterLink({ id: w.sub })).fileName).toBe('LO-0001.pdf')
      w.mailer.clear()
      expect(await grace.emailLetter({ id: w.sub, kind: 'allocation_letter' })).toEqual({
        emailed: true,
      })
      expect(w.mailer.messages[0]?.attachments?.[0]?.name).toBe('AL-0001.pdf')
    }))
})

describe('sales.subscriptions.reissueAllocation', () => {
  it('issues v2 with the same AL number, supersedes v1 and leaves the allocation as it was', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      await w.pay(TO_FIFTY)
      const first = await w.allocate({ emailLetter: false })
      const [before] = await tx.select().from(unitAllocations)
      await w.pay('5000000.00')
      const out = await w.as(w.grace.user).client.sales.subscriptions.reissueAllocation({
        id: w.sub,
        expectedVersion: await w.version(),
        reason: 'Address corrected',
        emailLetter: false,
      })
      expect(out.letter).toMatchObject({ number: 'AL-0001', version: 2, emailed: 'skipped' })
      expect(out.subscription.allocationLetters.map((l) => [l.version, l.status])).toEqual([
        [2, 'issued'],
        [1, 'superseded'],
      ])
      const [after] = await tx.select().from(unitAllocations)
      expect(after).toEqual(before)
      const [v1] = await tx
        .select({ status: salesDocuments.status })
        .from(salesDocuments)
        .where(eq(salesDocuments.id, first.letter.id))
      expect(v1?.status).toBe('superseded')
    }))

  it('refuses a sale with no allocation, and one recorded from the register', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      const reissue = async () =>
        w.as(w.grace.user).client.sales.subscriptions.reissueAllocation({
          id: w.sub,
          expectedVersion: await w.version(),
          reason: 'Name corrected',
          emailLetter: false,
        })
      await expect(reissue()).rejects.toMatchObject({ data: { reason: 'not_allocated' } })
      await w.pay(TO_FIFTY)
      await w.importAllocation()
      await expect(reissue()).rejects.toMatchObject({
        data: { reason: 'import_allocation' },
        message:
          "This allocation was recorded from your sales register, so there's no letter to reissue.",
      })
      expect((await w.detail()).allocation).toMatchObject({
        state: 'allocated',
        source: 'import',
        allocatedOn: '2025-03-12',
        letterId: null,
      })
    }))
})

describe('reissue refusals', () => {
  const reissue = async (w: AllocationWorld) =>
    w.as(w.grace.user).client.sales.subscriptions.reissueAllocation({
      id: w.sub,
      expectedVersion: await w.version(),
      reason: 'Address corrected',
      emailLetter: false,
    })

  it('waits while KYC is flagged, and while the project is archived', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      await w.pay(TO_FIFTY)
      await w.allocate({ emailLetter: false })
      await w.setKyc({ status: 'flagged' })
      await expect(reissue(w)).rejects.toMatchObject({
        data: { reason: 'kyc_not_satisfied' },
        message: "Verify Adaeze Okonkwo's KYC first.",
      })
      await w.setKyc({ status: 'verified' })
      await w.archiveProject()
      await expect(reissue(w)).rejects.toMatchObject({ data: { reason: 'project_archived' } })
    }))

  it('stops at 20 versions with plain words', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      await w.pay(TO_FIFTY)
      const out = await w.allocate({ emailLetter: false })
      // Straight to v20 (the letters' guards freeze versions): the 21st is refused.
      await w.bypass(() =>
        tx.execute(sql`update sales_documents set version = 20 where id = ${out.letter.id}`),
      )
      await expect(reissue(w)).rejects.toMatchObject({
        data: { reason: 'too_many_versions' },
        message:
          "This allocation letter has 20 versions, the most it can have, so it can't be reissued again.",
      })
    }))
})

describe('the reissue flag agrees with Reissue', () => {
  const allocated = async (w: AllocationWorld) => {
    await w.pay(TO_FIFTY)
    return w.allocate({ emailLetter: false })
  }
  const blockers: [string, (w: AllocationWorld, letterId: string) => Promise<unknown>][] = [
    ['an expired ID', (w) => w.setKyc({ idType: 'passport', idExpiresOn: '2026-01-01' })],
    ['flagged KYC', (w) => w.setKyc({ status: 'flagged' })],
    ['an archived project', (w) => w.archiveProject()],
    ['placeholder terms', (w) => w.dropTerms()],
    [
      'the 20-version cap',
      (w, letterId) =>
        w.bypass(() =>
          w.tx.execute(sql`update sales_documents set version = 20 where id = ${letterId}`),
        ),
    ],
  ]

  it.each(blockers)('is off with the refusal’s own words for %s', (_, block) =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      const out = await allocated(w)
      await block(w, out.letter.id)
      const d = await w.detail()
      expect(d.can.reissueAllocation).toBe(false)
      expect(d.allocation.reissueReasonText).toEqual(expect.any(String))
      await expect(reissueAs(w)).rejects.toMatchObject({ message: d.allocation.reissueReasonText })
    }),
  )

  it('is on with no reason exactly when Reissue runs, and off for Sales view', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      await allocated(w)
      const d = await w.detail()
      expect(d.can.reissueAllocation).toBe(true)
      expect(d.allocation.reissueReasonText).toBeNull()
      expect((await w.detail(w.viewer.user)).can.reissueAllocation).toBe(false)
      await expect(reissueAs(w)).resolves.toMatchObject({ letter: { version: 2 } })
    }))

  it('gives no reissue reason before allocation or for a register allocation', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      expect((await w.detail()).allocation.reissueReasonText).toBeNull()
      await w.pay(TO_FIFTY)
      await w.importAllocation()
      const d = await w.detail()
      expect(d.allocation.reissueReasonText).toBeNull()
      expect(d.can.reissueAllocation).toBe(false)
    }))
})

describe('the buyer’s email on the detail', () => {
  it('gives the masked form only, and null with no email on file', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      await tx
        .update(contacts)
        .set({ email: 'adaeze.okonkwo@example.com' })
        .where(eq(contacts.id, w.adaeze.id))
      const d = await w.detail()
      expect(d.buyer).toEqual({
        id: w.adaeze.id,
        name: 'Adaeze Okonkwo',
        emailMasked: 'a•••@example.com',
      })
      expect(JSON.stringify(d)).not.toContain('adaeze.okonkwo')
      await tx.update(contacts).set({ email: null }).where(eq(contacts.id, w.adaeze.id))
      expect((await w.detail()).buyer.emailMasked).toBeNull()
    }))
})

describe('a receipt reversed after allocation', () => {
  it('leaves the allocation and warns with both percentages', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      await w.reverseRule()
      const late = await w.pay(TO_FIFTY)
      await w.allocate({ emailLetter: false })
      const asked = await w.as(w.tunde.user).client.finance.receipts.reverse({
        id: late.receipt.id,
        reason: 'wrong_amount',
        note: 'Bounced',
      })
      if (asked.status !== 'pending') throw new Error('expected pending')
      await w
        .as(w.aisha.user)
        .client.approvals.decide({ requestId: asked.requestId, decision: 'approve' })
      const d = await w.detail()
      expect(d.allocation.state).toBe('allocated')
      expect(d.warnings).toContain('Allocated at 50% paid; now 30% paid.')
    }))
})
