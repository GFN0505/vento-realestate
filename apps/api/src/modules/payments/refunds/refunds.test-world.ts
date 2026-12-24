import { randomUUID } from 'node:crypto'
import { type RefundKind, subscriptionRef } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import {
  approvalDecisions,
  approvalRequests,
  projectLetterTerms,
  refunds,
  subscriptionEndings,
  subscriptions,
} from '@/db/schema'
import { TODAY } from '@/modules/sales/sales.test-world'
import type { TestUser } from '@/test/factories'
import { DEPOSIT, receiptsWorld } from '../receipts.test-world'
import { type KeptOverride, refundQuoteFor } from './quote'
import { recordRefundDue } from './record-due'

// The refunds tests' world (Sales slice 7 plan §8): the receipts world plus a way to end a sale
// and record its refund due. Sales' own tests end sales through `endSubscription` and approvals;
// these write the ending row (with a decided request when money was received) and move the status
// directly, so any sale can end as either kind (the deferred guards only run at commit, and these
// tests roll back), then call the payments seam exactly as the ending does.

export async function refundsWorld(db: DbOrTx) {
  const w = await receiptsWorld(db)
  const seam = { organizationId: w.org.id, actor: { userId: w.grace.user.id, name: 'Grace Umeh' } }
  const saleOf = async (id: string) => {
    const [s] = await db
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.organizationId, w.org.id), eq(subscriptions.id, id)))
    if (!s) throw new Error('no sale')
    return s
  }
  /** Victoria Gardens Phase 2's refund terms (the letter text stays a placeholder-like line). */
  const setTerms = async (
    onCancel: { percent: string; clause: string | null },
    onDefault: { percent: string; clause: string | null },
  ) => {
    const values = {
      cancelKeepPercent: onCancel.percent,
      cancelClause: onCancel.clause,
      defaultKeepPercent: onDefault.percent,
      defaultClause: onDefault.clause,
    }
    await db
      .insert(projectLetterTerms)
      .values({
        organizationId: w.org.id,
        projectId: w.vg.id,
        body: 'Terms of sale.',
        updatedByUserId: w.org.owner.id,
        ...values,
      })
      .onConflictDoUpdate({
        target: [projectLetterTerms.organizationId, projectLetterTerms.projectId],
        set: values,
      })
  }
  /** An active sale of `unit` with its deposit paid (NGN, or GBP at `fx`). */
  const paidSale = async (unit: string, o: { fx?: string; amount?: string } = {}) => {
    // A-01 has its own corner price; C-01 and C-02 are 4-bed terraces.
    const listPrice =
      unit === 'A-01' ? '90000000.00' : unit.startsWith('C-') ? '98000000.00' : undefined
    const sub = await w.offer(unit, w.adaeze.id, {
      ...(listPrice && { listPrice }),
      ...(o.fx && { fx: { rate: o.fx } }),
    })
    await w.record(
      w.tunde.user,
      sub,
      o.amount ?? (o.fx ? '10000.00' : DEPOSIT),
      o.fx
        ? {
            currency: 'GBP',
            account: w.vgGbp,
            fx: { rate: o.fx, source: 'cbn_official', date: TODAY },
            method: 'foreign_transfer',
          }
        : {},
    )
    return sub
  }
  /**
   * Ends the sale directly (test-only), as the last approval would: with money received, a request
   * by Grace on its last step with Aisha's and Olumide's approvals and the quote in its payload
   * (0085 checks all of it), then the ending row and the status, then the request approved.
   * Returns the ending's id.
   */
  const end = async (
    id: string,
    kind: RefundKind,
    override: KeptOverride | null = null,
  ): Promise<string> => {
    const s = await saleOf(id)
    const q = await refundQuoteFor(db, s, kind, override, TODAY)
    const received = q?.received ?? '0.00'
    const reason = kind === 'cancelled' ? 'buyer_asked' : 'missed_payments'
    let approvalRequestId: string | null = null
    if (q) {
      const [r] = await db
        .insert(approvalRequests)
        .values({
          organizationId: w.org.id,
          actionKey: 'sales.subscription.end',
          module: 'sales',
          subjectType: 'subscription',
          subjectId: id,
          payload: {
            subscriptionId: id,
            expectedVersion: s.version,
            kind,
            reason,
            note: 'Test ending',
            effectiveOn: TODAY,
            quote: q,
          },
          summary: {},
          reason: 'Test ending',
          makerMemberId: w.grace.member.id,
          makerUserId: w.grace.user.id,
          makerName: 'Grace Umeh',
          stepCount: 2,
          currentStep: 2,
          policy: 'test',
          expiresAt: new Date(Date.now() + 86_400_000),
        })
        .returning({ id: approvalRequests.id })
      if (!r) throw new Error('no request')
      approvalRequestId = r.id
      await db.insert(approvalDecisions).values([
        {
          organizationId: w.org.id,
          requestId: r.id,
          position: 1,
          memberId: w.aisha.member.id,
          userId: w.aisha.user.id,
          memberName: 'Aisha Bello',
          decision: 'approve',
        },
        {
          organizationId: w.org.id,
          requestId: r.id,
          position: 2,
          memberId: w.org.ownerMemberId,
          userId: w.org.owner.id,
          memberName: 'Olumide Bankole',
          decision: 'approve',
        },
      ])
    }
    const [e] = await db
      .insert(subscriptionEndings)
      .values({
        organizationId: w.org.id,
        entityId: s.entityId,
        projectId: s.projectId,
        unitId: s.unitId,
        subscriptionId: id,
        kind,
        reason,
        note: 'Test ending',
        endedOn: TODAY,
        statusBefore: s.status,
        requestedByUserId: w.grace.user.id,
        approvalRequestId,
        approvedBy: approvalRequestId
          ? [
              { name: 'Aisha Bello', position: 1 },
              { name: 'Olumide Bankole', position: 2 },
            ]
          : null,
        received,
        currency: s.currency,
      })
      .returning({ id: subscriptionEndings.id })
    if (!e) throw new Error('no ending')
    await db
      .update(subscriptions)
      .set({ status: kind, version: sql`${subscriptions.version} + 1` })
      .where(and(eq(subscriptions.organizationId, w.org.id), eq(subscriptions.id, id)))
    if (approvalRequestId) {
      await db
        .update(approvalRequests)
        .set({ status: 'approved', decidedAt: new Date() })
        .where(eq(approvalRequests.id, approvalRequestId))
    }
    return e.id
  }
  const quote = async (id: string, kind: RefundKind, override: KeptOverride | null = null) =>
    refundQuoteFor(db, await saleOf(id), kind, override, TODAY)
  /** Ends the sale and records its refund due, as the ending will. */
  const endWithRefund = async (
    id: string,
    kind: RefundKind,
    override: KeptOverride | null = null,
  ) => {
    const q = await quote(id, kind, override)
    if (!q) throw new Error('nothing received')
    const endingId = await end(id, kind, override)
    const s = await saleOf(id)
    const { refundId } = await recordRefundDue(
      db,
      seam,
      { ...s, number: subscriptionRef(s.number) },
      q,
      { id: endingId, endedOn: TODAY, inApproval: false },
    )
    return { refundId, quote: q, endingId }
  }
  const refundRow = async (refundId: string) => {
    const [r] = await db.select().from(refunds).where(eq(refunds.id, refundId))
    if (!r) throw new Error('no refund')
    return r
  }
  /** What the Record refund payment sheet sends. */
  const payInput = (
    refundId: string,
    amount: string,
    o: {
      account?: string
      paidOn?: string
      fx?: { rate: string; source: 'cbn_official' | 'bank' | 'manual'; date: string } | null
      requestKey?: string
    } = {},
  ) => ({
    refundId,
    amount,
    paidOn: o.paidOn ?? TODAY,
    collectionAccountId: o.account ?? w.wema,
    bankReference: 'TRF-REFUND-1',
    note: null,
    fx: o.fx ?? null,
    requestKey: o.requestKey ?? randomUUID(),
  })
  const pay = (user: TestUser, ...args: Parameters<typeof payInput>) =>
    w.client(user).client.finance.refunds.recordPayment(payInput(...args))
  return {
    ...w,
    seam,
    saleOf,
    setTerms,
    paidSale,
    end,
    quote,
    endWithRefund,
    refundRow,
    payInput,
    pay,
  }
}

export type RefundsWorld = Awaited<ReturnType<typeof refundsWorld>>
