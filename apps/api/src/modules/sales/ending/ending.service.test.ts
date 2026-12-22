import { addDays } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { approvalRequests, subscriptions, unitAllocations } from '@/db/schema'
import { DEPOSIT } from '@/modules/payments/receipts.test-world'
import { withRollback } from '@/test/db'
import { createBuyer, createMember } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { TODAY } from '../sales.test-world'
import { endingWorld } from './ending.test-world'

// Ending a sale through the real procedures (Sales slice 7 plan §8 *Ending*, decision 0051).

const T = { timeout: 30_000 }

describe('ending a sale with nothing received', T, () => {
  it('cancels an offer at once: status, unit, schedule, letter, ending row, audit; no refund', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      const sub = await w.offer('A-03', w.adaeze.id)
      expect(await w.unitStatus('A-03')).toBe('reserved')
      const out = await w.end(w.grace.user, sub, 'cancelled')
      expect(out).toMatchObject({ outcome: 'ended', requestId: null })
      expect(out.notice).toMatch(/^SUB-\d{4} cancelled\. A-03 is available again\.$/)
      expect(out.subscription).toMatchObject({
        status: 'cancelled',
        pendingEnd: null,
        ending: { kind: 'cancelled', reason: 'buyer_asked', byName: 'Grace Umeh', approvers: [] },
        can: { cancel: false, markDefaulted: false },
      })
      expect(await w.unitStatus('A-03')).toBe('available')
      expect((await w.rows(sub)).every((r) => r.voidReason === 'ended')).toBe(true)
      expect(await w.letters(sub)).toEqual([
        { kind: 'letter_of_offer', status: 'void', voidReason: 'ended' },
      ])
      expect(await w.endingRow(sub)).toMatchObject({
        received: '0.00',
        approvalRequestId: null,
        approvedBy: null,
        statusBefore: 'offered',
      })
      expect(await w.refundOf(sub)).toBeNull()
      expect(
        await tx.select().from(approvalRequests).where(eq(approvalRequests.subjectId, sub)),
      ).toEqual([])
      const [audit] = await w.audits('sales.subscription.cancelled', sub)
      expect(audit?.metadata).toMatchObject({ received: '0.00', reason: 'buyer_asked' })
      expect(audit?.metadata).not.toHaveProperty('approvedBy')
    }))

  it('shows the quote: nothing received, at once, the effects', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      const sub = await w.offer('A-03', w.adaeze.id)
      const q = await w.quoteOf(w.grace.user, sub, 'cancelled')
      expect(q).toMatchObject({
        received: '0.00',
        quote: null,
        receiptCount: 0,
        can: { atOnce: true, needsApproval: false },
        blockers: [],
        unit: { number: 'A-03', listPriceNow: '85000000.00' },
      })
      expect(q.effects[0]).toBe("A-03 becomes available at today's list price, ₦85,000,000.00.")
      expect(q.effects).toContain('Letters are marked void.')
    }))

  it('refuses a date before the sale or after today, and a stale version', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      const sub = await w.offer('A-03', w.adaeze.id)
      await expect(
        w.end(w.grace.user, sub, 'cancelled', { effectiveOn: '2099-01-01' }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'effective_on' } })
      await expect(
        w.end(w.grace.user, sub, 'cancelled', { expectedVersion: 99 }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'stale' } })
    }))

  it('refuses when money landed while the sheet was open (money_received)', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      const sub = await w.offer('A-03', w.adaeze.id)
      const sent = await w.input(sub, 'cancelled')
      await w.record(w.tunde.user, sub, '1000000.00')
      await expect(
        w.client(w.grace.user).client.sales.subscriptions.end(sent),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'money_received' },
        message: expect.stringContaining('Check the refund and send for approval.'),
      })
    }))
})

describe('ending a sale with money received', T, () => {
  it('is refused with no rule, before anything is saved', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      const sub = await w.paidSale('A-02')
      await expect(w.end(w.grace.user, sub, 'cancelled')).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'no_rule' },
      })
      expect(await w.endingRow(sub)).toBeNull()
      expect(await w.status(sub)).toBe('active')
    }))

  it('waits for Finance then Owner; on the last approval the sale ends with its refund', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      await w.endRule()
      const sub = await w.overdueSale('A-02')
      const asked = await w.end(w.grace.user, sub, 'defaulted')
      expect(asked).toMatchObject({ outcome: 'sent_for_approval' })
      expect(asked.subscription.pendingEnd).toMatchObject({ kind: 'defaulted', isOwn: true })
      expect(asked.subscription.can.markDefaulted).toBe(false)
      const requestId = asked.requestId ?? ''
      expect(await w.status(sub)).toBe('active')
      expect(await w.endingRow(sub)).toBeNull()
      await expect(w.approve(w.grace.user, requestId)).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await w.approve(w.aisha.user, requestId)
      expect(await w.status(sub)).toBe('active')
      await w.approve(w.org.owner, requestId)
      expect(await w.status(sub)).toBe('defaulted')
      expect(await w.unitStatus('A-02')).toBe('available')
      const ending = await w.endingRow(sub)
      expect(ending).toMatchObject({
        kind: 'defaulted',
        received: DEPOSIT,
        approvalRequestId: requestId,
        approvedBy: [
          { name: 'Aisha Bello', position: 1 },
          { name: 'Olumide Bankole', position: 2 },
        ],
      })
      expect(await w.refundOf(sub)).toMatchObject({
        endingId: ending?.id,
        received: DEPOSIT,
        termsPercent: '15.00',
        termsClause: '9.2',
        kept: '3825000.00',
        due: '21675000.00',
      })
      const [audit] = await w.audits('sales.subscription.defaulted', sub)
      expect(audit?.metadata).toMatchObject({ approvalRequestId: requestId })
      const detail = await w.client(w.grace.user).client.sales.subscriptions.get({ id: sub })
      expect(detail.ending?.approvers).toEqual(['Aisha Bello', 'Olumide Bankole'])
      expect(detail.money.refund).toMatchObject({ due: '21675000.00', outstanding: '21675000.00' })
    }))

  it('freezes the quote asked for: later terms do not change the refund, and a changed deduction shows with its reason', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      await w.endRule()
      const sub = await w.paidSale('A-02')
      const asked = await w.end(w.grace.user, sub, 'cancelled', {
        keptOverride: { amount: '1000000.00', reason: 'Goodwill: the buyer relocated' },
      })
      const req = await w.request(asked.requestId ?? '')
      if (!req) throw new Error('no request')
      const changes = (req.summary as { changes: { field: string; after: string }[] }).changes
      expect(changes.find((c) => c.field === 'Deduction')?.after).toBe(
        'Changed: ₦1,000,000.00 kept (terms: Clause 9.1: 10.00%, ₦2,550,000.00) · Goodwill: the buyer relocated',
      )
      await w.setTerms({ percent: '50.00', clause: '1.1' }, { percent: '50.00', clause: '1.2' })
      await w.approve(w.aisha.user, asked.requestId ?? '')
      await w.approve(w.org.owner, asked.requestId ?? '')
      expect(await w.refundOf(sub)).toMatchObject({
        termsPercent: '10.00',
        termsClause: '9.1',
        kept: '1000000.00',
        due: '24500000.00',
        changeReason: 'Goodwill: the buyer relocated',
      })
    }))

  it('ends an allocated sale: the allocation ends with the kind, the AL letter is void, the unit freed', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      await w.endRule()
      const sub = await w.paidSale('C-01', { amount: '60000000.00' })
      const [s] = await tx.select().from(subscriptions).where(eq(subscriptions.id, sub))
      await w.client(w.grace.user).client.sales.subscriptions.allocate({
        id: sub,
        expectedVersion: s?.version ?? 0,
        emailLetter: false,
      })
      expect(await w.unitStatus('C-01')).toBe('allocated')
      await w.endApproved(sub, 'cancelled')
      const [a] = await tx
        .select()
        .from(unitAllocations)
        .where(eq(unitAllocations.subscriptionId, sub))
      expect(a?.endedReason).toBe('cancelled')
      expect(a?.endedAt).not.toBeNull()
      expect(await w.unitStatus('C-01')).toBe('available')
      expect(await w.letters(sub)).toEqual([
        { kind: 'letter_of_offer', status: 'void', voidReason: 'ended' },
        { kind: 'allocation_letter', status: 'void', voidReason: 'ended' },
      ])
      expect(await w.audits('sales.allocation.ended', sub)).toHaveLength(1)
    }))

  it('expires the request when a payment lands while it waits', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      await w.endRule()
      const sub = await w.paidSale('A-02')
      const asked = await w.end(w.grace.user, sub, 'cancelled')
      await w.approve(w.aisha.user, asked.requestId ?? '')
      await w.record(w.tunde.user, sub, '500000.00', { reference: 'LATE-1' })
      await expect(w.approve(w.org.owner, asked.requestId ?? '')).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'approval_stale' },
      })
      expect((await w.request(asked.requestId ?? ''))?.status).toBe('expired')
      expect(await w.status(sub)).toBe('active')
    }))
})

describe('what blocks an ending', T, () => {
  it('not_overdue: a sale with nothing overdue cannot be marked as defaulted', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      const sub = await w.paidSale('A-02')
      const q = await w.quoteOf(w.grace.user, sub, 'defaulted')
      expect(q.blockers.map((b) => b.reason)).toEqual(['not_overdue'])
      expect(q.can).toEqual({ atOnce: false, needsApproval: false })
      await expect(w.end(w.grace.user, sub, 'defaulted')).rejects.toMatchObject({
        data: { reason: 'not_overdue' },
        message: 'Only overdue subscriptions can be marked as defaulted.',
      })
    }))

  it('not_endable: an offer cannot default, and an ended sale cannot end again', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      const sub = await w.offer('A-03', w.adaeze.id)
      await expect(w.end(w.grace.user, sub, 'defaulted')).rejects.toMatchObject({
        data: { reason: 'not_endable' },
      })
      await w.end(w.grace.user, sub, 'cancelled')
      await expect(w.end(w.grace.user, sub, 'cancelled')).rejects.toMatchObject({
        data: { reason: 'not_endable' },
        message: 'Only offered or active sales can be cancelled.',
      })
    }))

  it('fully_paid: an offer paid in full while KYC is pending cannot be cancelled', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      const buyer = await createBuyer(tx, w.org, { name: 'Bisi Pending', phone: '+2348011112222' })
      const sub = await w.offer('A-03', buyer.id)
      const before = await w.client(w.grace.user).client.sales.subscriptions.get({ id: sub })
      await w.record(w.tunde.user, sub, before.money.contractTotal, { reference: 'FULL-1' })
      expect(await w.status(sub)).toBe('offered')
      const q = await w.quoteOf(w.grace.user, sub, 'cancelled')
      expect(q.blockers.map((b) => b.reason)).toEqual(['fully_paid'])
      await expect(w.end(w.grace.user, sub, 'cancelled')).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'fully_paid' },
        message: expect.stringMatching(/^SUB-\d{4} is paid in full, so it can't be cancelled\.$/),
      })
    }))

  it('cash_held: cash held for AML review blocks ending until cleared or reversed', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      await w.endRule()
      const sub = await w.offer('A-03', w.adaeze.id)
      const r = await w.record(w.tunde.user, sub, '6000000.00', {
        method: 'cash',
        reference: 'CASH-1',
      })
      expect(r.held).toBe(true)
      const q = await w.quoteOf(w.grace.user, sub, 'cancelled')
      expect(q.blockers[0]).toMatchObject({ reason: 'cash_held', receiptId: r.receipt.id })
      await expect(w.end(w.grace.user, sub, 'cancelled')).rejects.toMatchObject({
        data: { reason: 'cash_held', receiptId: r.receipt.id },
        message: expect.stringContaining('₦6,000,000.00 is held for AML review on this sale'),
      })
    }))

  it('reversal_waiting and end_waiting: a waiting request blocks another ending', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      await w.endRule()
      await w.reverseRule()
      const sub = await w.paidSale('A-02')
      const second = await w.record(w.tunde.user, sub, '100000.00', { reference: 'EXTRA-1' })
      const reversal = await w.client(w.tunde.user).client.finance.receipts.reverse({
        id: second.receipt.id,
        reason: 'wrong_amount',
        note: 'Typed the wrong amount',
      })
      await expect(w.end(w.grace.user, sub, 'cancelled')).rejects.toMatchObject({
        data: { reason: 'reversal_waiting', receiptId: second.receipt.id },
      })
      if (reversal.status !== 'pending') throw new Error('expected pending')
      await w.client(w.tunde.user).client.approvals.cancel({ id: reversal.requestId })
      await w.end(w.grace.user, sub, 'cancelled')
      await expect(w.end(w.grace.user, sub, 'cancelled')).rejects.toMatchObject({
        data: { reason: 'end_waiting' },
      })
    }))
  it('a reversal cannot be asked for while an ending waits (end_waiting)', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      await w.endRule()
      await w.reverseRule()
      const sub = await w.paidSale('A-02')
      const extra = await w.record(w.tunde.user, sub, '100000.00', { reference: 'EXTRA-1' })
      const asked = await w.end(w.grace.user, sub, 'cancelled')
      await expect(
        w.client(w.tunde.user).client.finance.receipts.reverse({
          id: extra.receipt.id,
          reason: 'wrong_amount',
          note: 'Typed the wrong amount',
        }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'end_waiting', requestId: asked.requestId },
      })
    }))
})

describe('after a sale has ended', T, () => {
  it('refuses a receipt, a reversal request, a call and allocation', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      await w.endRule()
      await w.reverseRule()
      const sub = await w.paidSale('A-02')
      const [first] = await tx
        .select({ id: sql<string>`id` })
        .from(sql`receipts`)
        .where(sql`subscription_id = ${sub}`)
      await w.endApproved(sub, 'cancelled')
      const tunde = w.client(w.tunde.user).client
      await expect(w.record(w.tunde.user, sub, '1000000.00')).rejects.toMatchObject({
        code: 'CONFLICT',
      })
      await expect(
        tunde.finance.receipts.reverse({
          id: first?.id ?? '',
          reason: 'wrong_amount',
          note: 'x y z',
        }),
      ).rejects.toMatchObject({
        data: { reason: 'sale_ended' },
        message: expect.stringMatching(
          /^SUB-\d{4} was cancelled on .*, and its refund was worked out with this receipt, so it can't be reversed\.$/,
        ),
      })
      const grace = w.client(w.grace.user).client
      await expect(
        grace.sales.calls.log({ subscriptionId: sub, outcome: 'reached' }),
      ).rejects.toMatchObject({ data: { reason: 'sale_ended' } })
      const [s] = await tx.select().from(subscriptions).where(eq(subscriptions.id, sub))
      await expect(
        grace.sales.subscriptions.allocate({
          id: sub,
          expectedVersion: s?.version ?? 0,
          emailLetter: false,
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT' })
    }))

  it('expires a reversal asked before the sale ended', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      await w.reverseRule()
      const sub = await w.offer('A-03', w.adaeze.id)
      const r = await w.record(w.tunde.user, sub, '1000000.00')
      const asked = await w.client(w.tunde.user).client.finance.receipts.reverse({
        id: r.receipt.id,
        reason: 'wrong_amount',
        note: 'Typed the wrong amount',
      })
      if (asked.status !== 'pending') throw new Error('expected pending')
      // Test-only: end it around the blocker, as an ending racing the request would.
      await w.endWithRefund(sub, 'cancelled')
      await expect(w.approve(w.aisha.user, asked.requestId)).rejects.toMatchObject({
        data: { reason: 'approval_stale' },
      })
    }))

  it('drops the sale from Overdue buyers and Home, and the statement shows the ending', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      await w.endRule()
      const sub = await w.overdueSale('A-02')
      const grace = w.client(w.grace.user).client
      expect((await grace.sales.overdue.list({})).items.map((i) => i.subscriptionId)).toContain(sub)
      await w.endApproved(sub, 'defaulted')
      expect((await grace.sales.overdue.list({})).items).toEqual([])
      expect((await grace.sales.home({})).overdue.buyers).toBe(0)
      const { loadStatement } = await import('@/modules/payments/statement/statement-snapshot')
      const ctx = await w.ctxOf(w.grace.user)
      const st = await loadStatement(ctx, sub, TODAY)
      expect(st.snapshot.ending).toMatchObject({
        kind: 'defaulted',
        endedOn: TODAY,
        refund: { due: '21675000.00', refunded: '0.00' },
      })
    }))
})

describe('who may end a sale', T, () => {
  it('Finance and Viewer read the quote but cannot ask; Sales limited elsewhere get NOT_FOUND', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      const sub = await w.offer('A-03', w.adaeze.id)
      const sent = await w.input(sub, 'cancelled')
      for (const user of [w.aisha.user, w.viewer.user]) {
        const c = w.client(user).client.sales.subscriptions
        expect((await c.endQuote({ subscriptionId: sub, kind: 'cancelled' })).can.atOnce).toBe(
          false,
        )
        await expect(c.end(sent)).rejects.toMatchObject({ code: 'FORBIDDEN' })
      }
      const parkviewSales = await createMember(tx, w.org, {
        role: 'sales',
        name: 'Bisi Parkview',
        entityIds: [w.parkview.id],
      })
      const pvProjectSales = await createMember(tx, w.org, {
        role: 'sales',
        name: 'Ope Parkview',
        projectIds: [w.pv.id],
      })
      for (const user of [parkviewSales.user, pvProjectSales.user]) {
        const c = w.client(user).client.sales.subscriptions
        await expect(c.endQuote({ subscriptionId: sub, kind: 'cancelled' })).rejects.toMatchObject({
          code: 'NOT_FOUND',
        })
        await expect(c.end(sent)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      const vgSales = await createMember(tx, w.org, {
        role: 'sales',
        name: 'Kemi Victoria',
        projectIds: [w.vg.id],
      })
      const out = await w.client(vgSales.user).client.sales.subscriptions.end(sent)
      expect(out.outcome).toBe('ended')
    }))

  it('caps ending at 20 a minute per person', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      const { client } = clientAs(tx, w.grace.user, {
        activeOrganizationId: w.org.id,
        rateLimit: true,
      })
      const missing = '01936f1e-8b2a-7c3d-9e4f-5a6b7c8d9e0f'
      const input = {
        subscriptionId: missing,
        expectedVersion: 1,
        kind: 'cancelled',
        reason: 'buyer_asked',
        note: 'The buyer asked',
        effectiveOn: TODAY,
        expectedReceived: '0.00',
      } as const
      for (let i = 0; i < 20; i++) {
        await expect(client.sales.subscriptions.end(input)).rejects.toMatchObject({
          code: 'NOT_FOUND',
        })
      }
      await expect(client.sales.subscriptions.end(input)).rejects.toMatchObject({
        code: 'TOO_MANY_REQUESTS',
      })
    }))
})

describe('while a reschedule waits (Sales slice 8)', T, () => {
  it('lists reschedule_waiting last, refuses to end, and expires an ending asked before', () =>
    withRollback(async (tx) => {
      const { salesRescheduleWorld } = await import('../reschedule/reschedule.test-world')
      const { INSTALMENT } = await import('@/modules/payments/reschedule/reschedule.test-world')
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      const { sub } = await w.partPaid('A-02', [INSTALMENT])
      const asked = await w.ask(sub, { months: 12, nextDueOn: addDays(TODAY, 30) })
      const grace = w.client(w.grace.user).client
      const q = await grace.sales.subscriptions.endQuote({ subscriptionId: sub, kind: 'cancelled' })
      expect(q.blockers.at(-1)).toMatchObject({
        reason: 'reschedule_waiting',
        requestId: asked.requestId,
        message: expect.stringMatching(
          /^A new schedule is waiting for approval on SUB-\d{4}\. Decide it first\.$/,
        ),
      })
      await expect(w.askEnd(sub, 'cancelled')).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'reschedule_waiting', requestId: asked.requestId },
      })
      // An ending asked before the reschedule (forced: the services refuse both ways) expires on
      // its last approval's re-check.
      await grace.approvals.cancel({ id: asked.requestId })
      const ending = await w.askEnd(sub, 'cancelled')
      await w.approvedRequest(
        sub,
        {
          fromVersion: 1,
          months: 12,
          nextDueOn: addDays(TODAY, 30),
          received: '0.00',
          balance: '1.00',
        },
        w.grace,
        { decided: false },
      )
      await w.approve(w.aisha.user, ending)
      await expect(w.approve(w.org.owner, ending)).rejects.toMatchObject({
        data: { reason: 'approval_stale' },
      })
      expect(await w.status(sub)).toBe('active')
    }))
})
