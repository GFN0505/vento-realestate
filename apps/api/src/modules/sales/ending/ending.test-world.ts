import type { EndKind, EndReason } from '@vento/shared'
import { and, asc, desc, eq } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import {
  approvalRequests,
  auditEvents,
  refunds,
  salesDocuments,
  scheduleRows,
  subscriptionEndings,
  units,
} from '@/db/schema'
import { refundsWorld } from '@/modules/payments/refunds/refunds.test-world'
import { createApprovalRule, type TestUser } from '@/test/factories'
import { backdate } from '../overdue/overdue.test-world'
import { TODAY } from '../sales.test-world'

// The ending tests' world (Sales slice 7 plan §8): the refunds world (receipts, accounts, Victoria
// Gardens' refund terms) plus the default rule *Cancel or default a subscription* (Finance, then
// Owner), an overdue sale (its schedule moved back 100 days, test-only), and the calls that ask
// for, approve and read an ending through the real procedures.

export const LEKKI_TERMS = [
  { percent: '10.00', clause: '9.1' },
  { percent: '15.00', clause: '9.2' },
] as const

type EndOptions = {
  reason?: EndReason
  note?: string
  effectiveOn?: string
  keptOverride?: { amount: string; reason: string } | null
  expectedReceived?: string
  expectedVersion?: number
}

export async function endingWorld(db: DbOrTx) {
  const w = await refundsWorld(db)
  await w.setTerms(LEKKI_TERMS[0], LEKKI_TERMS[1])
  const endRule = () =>
    createApprovalRule(db, w.org, {
      actionKey: 'sales.subscription.end',
      steps: [['finance'], ['owner']],
    })
  /** An active sale with its deposit paid and instalments 100 days overdue. */
  const overdueSale = async (unit: string) => {
    const sub = await w.paidSale(unit)
    await backdate(db, sub, 100)
    return sub
  }
  const quoteOf = (user: TestUser, subscriptionId: string, kind: EndKind) =>
    w.client(user).client.sales.subscriptions.endQuote({ subscriptionId, kind })
  /** What the end sheet sends, from what its quote showed. */
  const input = async (subscriptionId: string, kind: EndKind, o: EndOptions = {}) => {
    const q = await quoteOf(w.org.owner, subscriptionId, kind)
    return {
      subscriptionId,
      expectedVersion: o.expectedVersion ?? q.version,
      kind,
      reason: o.reason ?? (kind === 'cancelled' ? 'buyer_asked' : 'missed_payments'),
      note: o.note ?? 'The buyer stopped paying',
      effectiveOn: o.effectiveOn ?? TODAY,
      expectedReceived: o.expectedReceived ?? q.received,
      keptOverride: o.keptOverride ?? null,
    } as const
  }
  const end = async (user: TestUser, subscriptionId: string, kind: EndKind, o?: EndOptions) =>
    w.client(user).client.sales.subscriptions.end(await input(subscriptionId, kind, o))
  const approve = (user: TestUser, requestId: string) =>
    w.client(user).client.approvals.decide({ requestId, decision: 'approve' })
  /** Asks as Grace, then Aisha (Finance) and Olumide (Owner) approve. */
  const endApproved = async (subscriptionId: string, kind: EndKind, o?: EndOptions) => {
    const asked = await end(w.grace.user, subscriptionId, kind, o)
    if (!asked.requestId) throw new Error('expected a request')
    await approve(w.aisha.user, asked.requestId)
    await approve(w.org.owner, asked.requestId)
    return asked.requestId
  }
  const endingRow = async (subscriptionId: string) =>
    (
      await db
        .select()
        .from(subscriptionEndings)
        .where(eq(subscriptionEndings.subscriptionId, subscriptionId))
    )[0] ?? null
  const refundOf = async (subscriptionId: string) =>
    (await db.select().from(refunds).where(eq(refunds.subscriptionId, subscriptionId)))[0] ?? null
  const unitStatus = async (number: string) =>
    (
      await db
        .select({ status: units.status })
        .from(units)
        .where(and(eq(units.organizationId, w.org.id), eq(units.number, number)))
    )[0]?.status
  const letters = (subscriptionId: string) =>
    db
      .select({
        kind: salesDocuments.kind,
        status: salesDocuments.status,
        voidReason: salesDocuments.voidReason,
      })
      .from(salesDocuments)
      .where(eq(salesDocuments.subscriptionId, subscriptionId))
      .orderBy(asc(salesDocuments.kind), asc(salesDocuments.version))
  const rows = (subscriptionId: string) =>
    db
      .select({
        voidedAt: scheduleRows.voidedAt,
        voidReason: scheduleRows.voidReason,
      })
      .from(scheduleRows)
      .where(eq(scheduleRows.subscriptionId, subscriptionId))
  const request = async (id: string) =>
    (await db.select().from(approvalRequests).where(eq(approvalRequests.id, id)))[0]
  const audits = (action: string, targetId: string) =>
    db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.action, action), eq(auditEvents.targetId, targetId)))
      .orderBy(desc(auditEvents.createdAt))
  return {
    ...w,
    /** The refunds world's direct ending (test-only: no request, no blockers). */
    endDirect: w.end,
    /** The receipts world's Record receipt input (shadowed below by the end sheet's). */
    receiptInput: w.input,
    endRule,
    overdueSale,
    quoteOf,
    input,
    end,
    approve,
    endApproved,
    endingRow,
    refundOf,
    unitStatus,
    letters,
    rows,
    request,
    audits,
  }
}

export type EndingWorld = Awaited<ReturnType<typeof endingWorld>>
