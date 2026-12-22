import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { approvalRequests, receipts } from '@/db/schema'
import { DEPOSIT } from '@/modules/payments/receipts.test-world'
import { withRollback } from '@/test/db'
import { createApprovalRule } from '@/test/factories'
import { TODAY } from '../sales.test-world'
import { endingWorld } from './ending.test-world'

// sales.subscription.end through the real service (decision 0024's plug-in test, plan §8): never
// without a rule or an approver, nothing changes while it waits, the maker can't approve, the
// summary shows the frozen quote in naira, and the last approval ends the sale.

const T = { timeout: 30_000 }

describe('sales.subscription.end', T, () => {
  it('refuses with no rule, and with nobody else able to approve', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      const sub = await w.paidSale('A-02')
      await expect(w.end(w.grace.user, sub, 'cancelled')).rejects.toMatchObject({
        data: { reason: 'no_rule' },
        message: expect.stringContaining('Cancelling or defaulting a subscription'),
      })
      // Admin is limited to Parkview's company: nobody covers Victoria Gardens.
      await createApprovalRule(tx, w.org, {
        actionKey: 'sales.subscription.end',
        steps: [['admin']],
      })
      await expect(w.end(w.grace.user, sub, 'cancelled')).rejects.toMatchObject({
        data: { reason: 'no_approver' },
      })
      expect(await w.endingRow(sub)).toBeNull()
    }))

  it('describes the ending in naira with the deduction, waits, and runs on the last approval', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      await w.endRule()
      const sub = await w.overdueSale('A-02')
      const asked = await w.end(w.grace.user, sub, 'defaulted')
      const req = await w.request(asked.requestId ?? '')
      expect(req).toMatchObject({
        actionKey: 'sales.subscription.end',
        module: 'sales',
        status: 'pending',
        amount: DEPOSIT,
        currency: 'NGN',
        ngnAmount: DEPOSIT,
        stepCount: 2,
        reason: 'The buyer stopped paying',
      })
      const summary = req?.summary as { title: string; changes: { field: string; after: string }[] }
      expect(summary.title).toMatch(/^Default SUB-\d{4} · Adaeze/)
      const field = (f: string) => summary.changes.find((c) => c.field === f)?.after
      expect(field('Deduction')).toBe('Clause 9.2: 15.00% kept · ₦3,825,000.00')
      expect(field('Refund due')).toBe('₦21,675,000.00')
      expect(field('What happens')).toBe('A-02 becomes available · letters void')
      await expect(w.approve(w.grace.user, req?.id ?? '')).rejects.toMatchObject({
        code: 'FORBIDDEN',
        data: { reason: 'own_request' },
      })
      const first = await w.approve(w.aisha.user, req?.id ?? '')
      expect(first.ran).toBe(false)
      expect(await w.status(sub)).toBe('active')
      const last = await w.approve(w.org.owner, req?.id ?? '')
      expect(last).toMatchObject({ ran: true })
      expect(await w.status(sub)).toBe('defaulted')
      const [requested] = await w.audits('sales.subscription.end_requested', sub)
      expect(requested?.metadata).toMatchObject({ requestId: req?.id, kind: 'defaulted' })
    }))

  it('expires when a reversal waits by the time it is approved', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      await w.endRule()
      await w.reverseRule()
      const sub = await w.paidSale('A-02')
      const extra = await w.record(w.tunde.user, sub, '100000.00', { reference: 'EXTRA-1' })
      const asked = await w.end(w.grace.user, sub, 'cancelled')
      // Asking now is refused (end_waiting); a reversal asked in the same instant, before that
      // check could see the ending's request, is what this stands in for (test-only insert).
      await tx.insert(approvalRequests).values({
        organizationId: w.org.id,
        actionKey: 'finance.receipt.reverse',
        module: 'finance',
        subjectType: 'receipt',
        subjectId: extra.receipt.id,
        payload: {
          receiptId: extra.receipt.id,
          reason: 'wrong_amount',
          note: 'Typed the wrong amount',
        },
        summary: {},
        reason: 'Typed the wrong amount',
        makerMemberId: w.tunde.member.id,
        makerUserId: w.tunde.user.id,
        makerName: 'Tunde',
        stepCount: 1,
        policy: 'test',
        expiresAt: new Date(Date.now() + 86_400_000),
      })
      await w.approve(w.aisha.user, asked.requestId ?? '')
      await expect(w.approve(w.org.owner, asked.requestId ?? '')).rejects.toMatchObject({
        data: { reason: 'approval_stale' },
      })
      const [expired] = await tx
        .execute<{ note: string | null }>(
          sql`select metadata->>'note' as note from audit_events
          where action = 'approval.expired' and metadata->>'approvalRequestId' = ${asked.requestId}`,
        )
        .then((r) => r.rows)
      expect(expired?.note).toMatch(/has a reversal waiting for approval/)
      expect(await w.status(sub)).toBe('active')
    }))

  it('values a USD sale in naira at each receipt’s own rate: request, summary and refund agree', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      await w.endRule()
      const sub = await w.offer('A-03', w.adaeze.id, { fx: { rate: '1500', currency: 'USD' } })
      const usd = (rate: string, reference: string) => ({
        currency: 'USD' as const,
        account: w.vgUsd,
        method: 'foreign_transfer' as const,
        fx: { rate, source: 'manual' as const, date: TODAY },
        reference,
      })
      await w.record(w.tunde.user, sub, '10000.00', usd('1500', 'USD-1'))
      await w.record(w.tunde.user, sub, '2000.00', usd('1520', 'USD-2'))
      const [{ ngn } = { ngn: '' }] = await tx
        .select({ ngn: sql<string>`sum(amount_ngn)::numeric(14,2)::text` })
        .from(receipts)
        .where(eq(receipts.subscriptionId, sub))
      expect(ngn).toBe('18040000.00')
      const asked = await w.end(w.grace.user, sub, 'cancelled')
      const req = await w.request(asked.requestId ?? '')
      expect(req).toMatchObject({ amount: '12000.00', currency: 'USD', ngnAmount: ngn })
      const summary = req?.summary as { changes: { field: string; after: string }[] }
      expect(summary.changes.find((c) => c.field === 'Received')?.after).toBe(
        '$12,000.00 (₦18,040,000.00)',
      )
      await w.approve(w.aisha.user, asked.requestId ?? '')
      await w.approve(w.org.owner, asked.requestId ?? '')
      expect(await w.refundOf(sub)).toMatchObject({
        currency: 'USD',
        received: '12000.00',
        receivedNgn: ngn,
      })
    }))
})
