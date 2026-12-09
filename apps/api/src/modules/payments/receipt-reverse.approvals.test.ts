import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import {
  approvalRequests,
  auditEvents,
  receiptReversals,
  receipts,
  subscriptions,
} from '@/db/schema'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { subscriptionMoney } from './money-read'
import { DEPOSIT, receiptsWorld } from './receipts.test-world'

// finance.receipt.reverse through the real services (payments plan §6): never without a rule,
// waits for Finance, the recorder can't approve, approval reverses and the money read stops
// counting it (instalments re-open), and a receipt reversed meanwhile expires the request.

async function money(
  tx: Parameters<Parameters<typeof withRollback>[0]>[0],
  orgId: string,
  id: string,
) {
  const [s] = await tx.select().from(subscriptions).where(eq(subscriptions.id, id))
  if (!s) throw new Error('no sub')
  return (await subscriptionMoney(tx, orgId, [s], TODAY)).get(id)
}

describe('finance.receipt.reverse', () => {
  it('is refused with no approval rule, and nothing changes', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      await tx.execute(sql`delete from approval_rules where organization_id = ${w.org.id}
        and action_key = 'finance.receipt.reverse'`)
      const sub = await w.offer('A-02', w.adaeze.id)
      const r = await w.record(w.tunde.user, sub, '1000000.00')
      await expect(
        w.client(w.tunde.user).client.finance.receipts.reverse({
          id: r.receipt.id,
          reason: 'recalled_by_bank',
          note: 'Cheque bounced',
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'no_rule' } })
      const [row] = await tx.select().from(receipts).where(eq(receipts.id, r.receipt.id))
      expect(row?.status).toBe('recorded')
    }))

  it('waits for Finance; the recorder cannot approve; approval reverses and re-opens the deposit', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      await w.reverseRule()
      const sub = await w.offer('A-02', w.adaeze.id)
      const r = await w.record(w.tunde.user, sub, DEPOSIT)
      expect(await w.status(sub)).toBe('active')
      const tunde = w.client(w.tunde.user).client
      const out = await tunde.finance.receipts.reverse({
        id: r.receipt.id,
        reason: 'wrong_subscription',
        note: 'Wrong buyer',
      })
      if (out.status !== 'pending') throw new Error('expected pending')
      const detail = await tunde.finance.receipts.get({ id: r.receipt.id })
      expect(detail).toMatchObject({ status: 'recorded', waiting: { requestId: out.requestId } })
      // The recorder is excluded even though Finance approves.
      await expect(
        tunde.approvals.decide({ requestId: out.requestId, decision: 'approve' }),
      ).rejects.toMatchObject({ code: expect.stringMatching(/FORBIDDEN|NOT_FOUND/) })

      await w.client(w.aisha.user).client.approvals.decide({
        requestId: out.requestId,
        decision: 'approve',
      })
      const after = await tunde.finance.receipts.get({ id: r.receipt.id })
      expect(after).toMatchObject({
        status: 'reversed',
        reversal: {
          reason: 'wrong_subscription',
          note: 'Wrong buyer',
          approvedBy: ['Aisha Bello'],
        },
        can: { reverse: false, email: false },
      })
      expect(after.appliedTo).toEqual([
        expect.objectContaining({ label: 'Deposit', status: 'due' }),
      ])
      expect(await money(tx, w.org.id, sub)).toMatchObject({
        received: '0.00',
        depositPaid: false,
        balance: '85000000.00',
      })
      // Sales never moves a sale back: it stays active and reads the money.
      expect(await w.status(sub)).toBe('active')
      const [rev] = await tx
        .select()
        .from(receiptReversals)
        .where(eq(receiptReversals.receiptId, r.receipt.id))
      expect(rev).toMatchObject({
        requestedByUserId: w.tunde.user.id,
        approvalRequestId: out.requestId,
      })
      const events = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.targetId, r.receipt.id),
            eq(auditEvents.action, 'finance.receipt.reversed'),
          ),
        )
      expect(events).toHaveLength(1)
      // The reversed PDF is a fresh render; the original stays as issued.
      const link = await tunde.finance.receipts.pdfLink({ id: r.receipt.id })
      expect(link.fileName).toBe('RCT-0001-reversed.pdf')
      const [kept] = await tx.select().from(receipts).where(eq(receipts.id, r.receipt.id))
      expect(kept?.pdfFileId).not.toBeNull()
      expect(kept?.reversedPdfFileId).not.toBeNull()
      expect(kept?.reversedPdfFileId).not.toBe(kept?.pdfFileId)
    }))

  it('refuses a second request, and expires the request when the receipt was reversed meanwhile', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      await w.reverseRule()
      const sub = await w.offer('A-02', w.adaeze.id)
      const r = await w.record(w.tunde.user, sub, '1000000.00')
      const ask = (user: typeof w.tunde.user) =>
        w.client(user).client.finance.receipts.reverse({
          id: r.receipt.id,
          reason: 'recalled_by_bank',
          note: 'Transfer recalled',
        })
      const first = await ask(w.tunde.user)
      if (first.status !== 'pending') throw new Error('pending')
      // A second request for the same receipt is refused while one waits.
      await expect(ask(w.aisha.user)).rejects.toMatchObject({ code: 'CONFLICT' })
      // Reversed meanwhile (written past the guards, as no other path can do it).
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx
        .update(receipts)
        .set({ status: 'reversed', reversedAt: new Date() })
        .where(eq(receipts.id, r.receipt.id))
      await tx.execute(sql`set local session_replication_role = origin`)
      await expect(
        w
          .client(w.aisha.user)
          .client.approvals.decide({ requestId: first.requestId, decision: 'approve' }),
      ).rejects.toMatchObject({ code: 'CONFLICT' })
      const [req] = await tx
        .select({ status: approvalRequests.status })
        .from(approvalRequests)
        .where(eq(approvalRequests.id, first.requestId))
      expect(req?.status).toBe('expired')
      expect(
        await tx
          .select()
          .from(receiptReversals)
          .where(eq(receiptReversals.receiptId, r.receipt.id)),
      ).toHaveLength(0)
    }))

  it('does not let a sales person ask for a reversal', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      await w.reverseRule()
      const sub = await w.offer('A-02', w.adaeze.id)
      const r = await w.record(w.tunde.user, sub, '1000000.00')
      await expect(
        w.client(w.grace.user).client.finance.receipts.reverse({
          id: r.receipt.id,
          reason: 'recalled_by_bank',
          note: 'Transfer recalled',
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }))
})
