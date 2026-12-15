import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, files, salesDocuments, unitAllocations, units } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createMember, createOrganization } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { allocationWorld, TO_FIFTY } from './allocation.test-world'

// Issue allocation letter (slice 6 plan §8): one transaction writes the AL letter, the `letter`
// allocation, the unit `allocated` and the audits; the email goes after commit; every refusal
// comes from its own condition, with the same words the page shows.

describe('sales.subscriptions.allocate', () => {
  it('issues AL-0001 v1, records the allocation and allocates the unit, audited', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      await w.pay(TO_FIFTY)
      const before = await w.version()
      const out = await w.allocate()
      expect(out.letter).toMatchObject({ number: 'AL-0001', version: 1, emailed: 'sent' })
      expect(out.subscription.allocation).toMatchObject({
        state: 'allocated',
        source: 'letter',
        allocatedByName: 'Grace Umeh',
        allocatedAtPercent: 50,
        thresholdPercent: 50,
      })
      expect(out.subscription).toMatchObject({ allocated: true, version: before + 1 })
      expect(out.subscription.allocationLetters).toMatchObject([
        { kind: 'allocation_letter', number: 'AL-0001', version: 1, status: 'issued' },
      ])
      const [a] = await tx
        .select()
        .from(unitAllocations)
        .where(eq(unitAllocations.subscriptionId, w.sub))
      expect(a).toMatchObject({
        source: 'letter',
        percentPaid: 50,
        thresholdPercent: 50,
        letterDocumentId: out.letter.id,
      })
      const [u] = await tx
        .select({ status: units.status })
        .from(units)
        .where(eq(units.id, a?.unitId ?? ''))
      expect(u?.status).toBe('allocated')
      const [doc] = await tx
        .select()
        .from(salesDocuments)
        .where(eq(salesDocuments.id, out.letter.id))
      expect(doc?.snapshot).toMatchObject({
        number: 'AL-0001',
        money: { percentPaid: 50, received: '42500000.00' },
      })
      const [pdf] = await tx
        .select({ purpose: files.purpose })
        .from(files)
        .where(eq(files.id, doc?.fileId ?? ''))
      expect(pdf?.purpose).toBe('allocation_letter_pdf')
    }))

  it('audits the allocation with the AL number and percentages only', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      await w.pay(TO_FIFTY)
      await w.allocate()
      const events = await tx
        .select({
          action: auditEvents.action,
          metadata: auditEvents.metadata,
          label: auditEvents.targetLabel,
        })
        .from(auditEvents)
        .where(and(eq(auditEvents.organizationId, w.org.id), eq(auditEvents.targetId, w.sub)))
      const issued = events.find((e) => e.action === 'sales.allocation.issued')
      expect(issued?.metadata).toMatchObject({
        number: 'AL-0001',
        percentPaid: 50,
        thresholdPercent: 50,
      })
      const text = JSON.stringify(events)
      for (const secret of ['Adaeze', 'Bourdillon', '42500000', '85000000']) {
        expect(text).not.toContain(secret)
      }
      const docs = await tx
        .select({ action: auditEvents.action, metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(eq(auditEvents.organizationId, w.org.id), eq(auditEvents.targetLabel, 'AL-0001')),
        )
      expect(docs.map((d) => d.action).sort()).toEqual([
        'sales.document.emailed',
        'sales.document.issued',
      ])
      expect(docs[0]?.metadata).toMatchObject({ kind: 'allocation_letter' })
    }))

  it('emails the letter to the buyer after commit, from the company, with the PDF', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      await w.pay(TO_FIFTY)
      w.mailer.clear()
      await w.allocate()
      expect(w.mailer.messages).toHaveLength(1)
      const m = w.mailer.messages[0]
      expect(m).toMatchObject({
        to: 'adaeze.okonkwo@example.com',
        tag: 'sales_letter',
        fromName: 'Victoria Gardens Dev. Ltd',
      })
      expect(m?.subject).toContain('your allocation letter for Unit A-02')
      expect(m?.text).toContain("You've paid ₦42,500,000.00 of ₦85,000,000.00 (50%).")
      expect(m?.attachments?.[0]?.name).toBe('AL-0001.pdf')
    }))

  it('keeps the allocation when the email fails', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      await w.pay(TO_FIFTY)
      w.mailer.failNext('transient')
      const out = await w.allocate()
      expect(out.letter.emailed).toBe('failed')
      expect(out.subscription.allocation.state).toBe('allocated')
    }))

  it('skips the email when asked and allocates a completed sale', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      await w.pay('59500000.00')
      expect(await w.status(w.sub)).toBe('completed')
      const out = await w.allocate({ emailLetter: false })
      expect(out.letter.emailed).toBe('skipped')
      expect(out.subscription).toMatchObject({ status: 'completed', allocated: true })
    }))

  it('refuses a stale version and a second allocation', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      await w.pay(TO_FIFTY)
      const v = await w.version()
      await expect(w.allocate({ version: v - 1 })).rejects.toMatchObject({
        data: { reason: 'stale' },
      })
      await w.allocate({ version: v })
      await expect(w.allocate()).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'already_allocated' },
        message: 'A-02 is already allocated.',
      })
    }))
})

describe('allocate refusals', () => {
  it('refuses below the threshold with the % paid', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      await expect(w.allocate()).rejects.toMatchObject({
        data: { reason: 'below_threshold' },
        message: '30% paid · allocation from 50%',
      })
    }))

  it('refuses when only held cash takes it over the threshold', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      await w.pay('11000000.00')
      const held = await w.pay('6000000.00', { method: 'cash', reference: 'CASH-1' })
      expect(held.held).toBe(true)
      await expect(w.allocate()).rejects.toMatchObject({
        data: { reason: 'held_cash' },
        message: '₦6,000,000.00 is held for AML review. It counts once cleared.',
      })
    }))

  it('refuses while KYC is not satisfied', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      await w.pay(TO_FIFTY)
      await w.setKyc({ idType: 'passport', idExpiresOn: '2026-03-03' })
      await expect(w.allocate()).rejects.toMatchObject({
        data: { reason: 'kyc_not_satisfied' },
        message: "Adaeze's ID expired on 3 Mar 2026. Add the new one.",
      })
    }))

  it('refuses while an instalment is overdue', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      await w.pay(TO_FIFTY)
      await w.makeOverdue(400)
      await expect(w.allocate()).rejects.toMatchObject({ data: { reason: 'overdue' } })
    }))

  it('refuses on blocked land, naming the parcel', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      await w.pay(TO_FIFTY)
      await w.caveat()
      await expect(w.allocate()).rejects.toMatchObject({
        data: { reason: 'sales_blocked' },
        message:
          'Caveat on Plot 22, Folu Ayo blocks allocation on Victoria Gardens Phase 2. Ask Land & legal.',
      })
    }))

  it('refuses with placeholder terms, and on an archived project', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      await w.pay(TO_FIFTY)
      await w.dropTerms()
      await expect(w.allocate()).rejects.toMatchObject({ data: { reason: 'terms_placeholder' } })
      await w.archiveProject()
      // The terms still come first (plan §2's order); the owner reaches the archived project.
      await expect(w.allocate({ user: w.org.owner })).rejects.toMatchObject({
        data: { reason: 'terms_placeholder' },
      })
    }))

  it('refuses an offer that is not sold yet', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      const offer = await w.offer('A-03', w.chidi.id)
      await expect(w.allocate({ id: offer })).rejects.toMatchObject({
        data: { reason: 'not_sold' },
        message: 'Only sold units can be allocated.',
      })
    }))
})

describe('allocate access', () => {
  it('needs Sales edit: a viewer and Finance are refused', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      await w.pay(TO_FIFTY)
      await expect(w.allocate({ user: w.viewer.user })).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(w.allocate({ user: w.tunde.user })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }))

  it('is NOT_FOUND for an admin limited to another company', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      await w.pay(TO_FIFTY)
      await expect(w.allocate({ user: w.funmi.user })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it("is NOT_FOUND for another organization's sale", () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      const other = await createOrganization(tx)
      const sales = await createMember(tx, other, { role: 'sales' })
      const client = clientAs(tx, sales.user).client
      const asked = { id: w.sub, expectedVersion: 1 }
      await expect(
        client.sales.subscriptions.allocate({ ...asked, emailLetter: false }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(
        client.sales.subscriptions.reissueAllocation({
          ...asked,
          reason: 'Name corrected',
          emailLetter: false,
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))
})
