import {
  buildReschedule,
  type Currency,
  type RescheduleReason,
  type RescheduleStart,
} from '@vento/shared'
import { and, desc, eq } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { approvalRequests, auditEvents, scheduleReschedules, subscriptions } from '@/db/schema'
import { rescheduleWorld } from '@/modules/payments/reschedule/reschedule.test-world'
import { createApprovalRule, type TestUser } from '@/test/factories'
import { TODAY } from '../sales.test-world'

// The Sales side of the reschedule tests (Sales slice 8 plan §8, PR 3): Payments' reschedule
// world (Victoria Gardens, Adaeze's A-02 on 24 months, receipts by Tunde, Grace in Sales, Aisha
// and Bola in Finance) plus the default rule *Reschedule a payment plan* (Any: Finance) and the
// calls the sheet and the approver make, through the real procedures: start, request (with the
// preview's digest worked out from start's rows, as the browser does), decide, cancel.

export type AskOptions = {
  months?: number
  nextDueOn?: string
  reason?: RescheduleReason
  note?: string
  /** Defaults to what start showed. */
  expectedVersion?: number
  expectedReceived?: string
  digest?: string
}

export async function salesRescheduleWorld(db: DbOrTx) {
  const w = await rescheduleWorld(db)
  /** The default rule: one step, Finance, every company. */
  const rule = () =>
    createApprovalRule(db, w.org, { actionKey: 'sales.schedule.reschedule', steps: [['finance']] })

  const start = (user: TestUser, subscriptionId: string, again?: string) =>
    w.client(user).client.sales.reschedules.start({ subscriptionId, ...(again && { again }) })

  /** What the sheet sends: its inputs and the digest of the browser's preview of them. */
  const inputFrom = (s: RescheduleStart, o: AskOptions = {}) => {
    const months = o.months ?? s.defaults.months
    const nextDueOn = o.nextDueOn ?? s.defaults.nextDueOn
    const preview = buildReschedule({
      lines: s.lines,
      currency: s.currency as Currency,
      ngnRate: s.rate?.rate ?? null,
      months,
      nextDueOn,
      today: s.today,
    })
    return {
      subscriptionId: s.subscription.id,
      expectedVersion: o.expectedVersion ?? s.subscription.version,
      expectedReceived: o.expectedReceived ?? s.received,
      months,
      nextDueOn,
      reason: o.reason ?? s.defaults.reason,
      note: o.note ?? 'Buyer asked for more time after a bad quarter',
      digest: o.digest ?? (preview.digest || 'none'),
    }
  }

  /** Named apart from the receipts world's `input` (Record receipt), which stays available. */
  const askInput = async (subscriptionId: string, o: AskOptions = {}) =>
    inputFrom(await start(w.org.owner, subscriptionId), o)

  /** Grace (or `user`) sends it for approval. */
  const ask = async (subscriptionId: string, o: AskOptions = {}, user: TestUser = w.grace.user) =>
    w.client(user).client.sales.reschedules.request(await askInput(subscriptionId, o))

  const approve = (user: TestUser, requestId: string) =>
    w.client(user).client.approvals.decide({ requestId, decision: 'approve' })

  /** Aisha approves, then the deferred guards run as the commit would. */
  const approved = async (requestId: string, user: TestUser = w.aisha.user) => {
    const out = await approve(user, requestId)
    await w.checkNow()
    return out
  }

  let endRuleMade = false
  /**
   * Grace asks to end the sale as `kind` (with the ending's rule, Finance then Owner, and Victoria
   * Gardens' refund terms), from what the end sheet's quote showed. Returns the request's id.
   */
  const askEnd = async (subscriptionId: string, kind: 'cancelled' | 'defaulted') => {
    if (!endRuleMade) {
      await createApprovalRule(db, w.org, {
        actionKey: 'sales.subscription.end',
        steps: [['finance'], ['owner']],
      })
      await w.setTerms({ percent: '10.00', clause: '9.1' }, { percent: '15.00', clause: '9.2' })
      endRuleMade = true
    }
    const grace = w.client(w.grace.user).client
    const q = await grace.sales.subscriptions.endQuote({ subscriptionId, kind })
    const out = await grace.sales.subscriptions.end({
      subscriptionId,
      expectedVersion: q.version,
      kind,
      reason: kind === 'cancelled' ? 'buyer_asked' : 'missed_payments',
      note: 'The buyer stopped paying',
      effectiveOn: TODAY,
      expectedReceived: q.received,
      keptOverride: null,
    })
    if (!out.requestId) throw new Error('expected an ending request')
    return out.requestId
  }

  const request = async (id: string) =>
    (await db.select().from(approvalRequests).where(eq(approvalRequests.id, id)))[0]

  const records = (subscriptionId: string) =>
    db
      .select()
      .from(scheduleReschedules)
      .where(eq(scheduleReschedules.subscriptionId, subscriptionId))
      .orderBy(scheduleReschedules.toVersion)

  const audits = (action: string, targetId: string) =>
    db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.organizationId, w.org.id),
          eq(auditEvents.action, action),
          eq(auditEvents.targetId, targetId),
        ),
      )
      .orderBy(desc(auditEvents.createdAt))

  const versionOf = async (id: string) =>
    (
      await db
        .select({ v: subscriptions.version })
        .from(subscriptions)
        .where(eq(subscriptions.id, id))
    )[0]?.v

  return {
    ...w,
    rule,
    start,
    inputFrom,
    askInput,
    ask,
    approve,
    approved,
    askEnd,
    request,
    records,
    audits,
    versionOf,
  }
}

export type SalesRescheduleWorld = Awaited<ReturnType<typeof salesRescheduleWorld>>
