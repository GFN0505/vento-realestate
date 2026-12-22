import {
  Decimal,
  type EndBlocker,
  type EndKind,
  moneyText,
  RESCHEDULE_WORDS,
  receiptRef,
  type SubscriptionMoney,
  type SubscriptionStatus,
  subscriptionRef,
} from '@vento/shared'
import { and, asc, eq, gt, sql } from 'drizzle-orm'
import { pendingRequestId } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import { runQueries } from '@/db/run-queries'
import { approvalRequests, receipts } from '@/db/schema'
import { conflict } from '@/lib/errors'
import { RESCHEDULE_ACTION } from '../reschedule/action'
import { SUBSCRIPTION_TARGET } from '../subscription-access'

// What's in the way of ending a sale (Sales slice 7 plan §5, question 3), in the order checked:
// the status, overdue for a default, cash held for AML review, a receipt reversal waiting for
// approval, an ending already waiting, and (slice 8) a new schedule waiting. A refund worked out on suspect or disputed money would
// be wrong, so both block until decided. Staff words only: the buyer never sees these.

export const END_ACTION = 'sales.subscription.end' as const

export type EndFacts = {
  number: number
  status: SubscriptionStatus
  kind: EndKind
  money: SubscriptionMoney
  heldReceipt: { id: string; number: number | null } | null
  waitingReversal: { receiptId: string; number: number | null; requestId: string } | null
  waitingEnd: string | null
  /** Sales slice 8: a reschedule waiting for approval on the sale. */
  waitingReschedule: string | null
}

const block = (
  reason: EndBlocker['reason'],
  message: string,
  ids: { receiptId?: string; requestId?: string } = {},
): EndBlocker => ({
  reason,
  message,
  receiptId: ids.receiptId ?? null,
  requestId: ids.requestId ?? null,
})

/** Every blocker that holds, in order; the first is the one shown. Pure. */
export function blockersFrom(f: EndFacts): EndBlocker[] {
  const out: EndBlocker[] = []
  const ref = subscriptionRef(f.number)
  // Paid in full, whatever the status: an offer can be fully paid while KYC is pending.
  if (f.money.fullyPaid || f.status === 'completed') {
    const doing = f.kind === 'cancelled' ? 'cancelled' : 'marked as defaulted'
    out.push(block('fully_paid', `${ref} is paid in full, so it can't be ${doing}.`))
  } else if (f.kind === 'defaulted' && f.status !== 'active') {
    out.push(
      block(
        'not_endable',
        f.status === 'offered'
          ? 'Only active subscriptions can be marked as defaulted. Cancel the offer instead.'
          : `${ref} has ended, so it can't be marked as defaulted.`,
      ),
    )
  } else if (f.status !== 'offered' && f.status !== 'active') {
    out.push(block('not_endable', 'Only offered or active sales can be cancelled.'))
  }
  if (
    f.kind === 'defaulted' &&
    f.status === 'active' &&
    f.money.overdue === null &&
    !f.money.fullyPaid
  ) {
    out.push(block('not_overdue', 'Only overdue subscriptions can be marked as defaulted.'))
  }
  if (new Decimal(f.money.held).gt(0)) {
    const on = f.heldReceipt?.number ? ` (${receiptRef(f.heldReceipt.number)})` : ''
    out.push(
      block(
        'cash_held',
        `${moneyText(f.money.held, f.money.currency)} is held for AML review on this sale${on}. Clear it or reverse it before ending the sale.`,
        { receiptId: f.heldReceipt?.id },
      ),
    )
  }
  if (f.waitingReversal) {
    const r = f.waitingReversal.number ? receiptRef(f.waitingReversal.number) : 'A receipt'
    out.push(
      block('reversal_waiting', `${r} has a reversal waiting for approval. Decide it first.`, {
        receiptId: f.waitingReversal.receiptId,
        requestId: f.waitingReversal.requestId,
      }),
    )
  }
  if (f.waitingEnd) {
    out.push(
      block('end_waiting', `Ending ${ref} is already waiting for approval.`, {
        requestId: f.waitingEnd,
      }),
    )
  }
  if (f.waitingReschedule) {
    out.push(
      block('reschedule_waiting', RESCHEDULE_WORDS.endingBlocked(ref), {
        requestId: f.waitingReschedule,
      }),
    )
  }
  return out
}

/**
 * The facts behind the blockers, read under whatever lock the caller holds. `ownRequestId`: the
 * request now being approved, which is not "another ending waiting".
 */
export async function endFacts(
  db: DbOrTx,
  organizationId: string,
  sub: { id: string; number: number; status: SubscriptionStatus },
  kind: EndKind,
  money: SubscriptionMoney,
  ownRequestId: string | null = null,
): Promise<EndFacts> {
  const subject = { type: SUBSCRIPTION_TARGET, id: sub.id }
  const [[held], [reversal], waiting, reschedule] = await runQueries(db, [
    () =>
      db
        .select({ id: receipts.id, number: receipts.number })
        .from(receipts)
        .where(
          and(
            eq(receipts.organizationId, organizationId),
            eq(receipts.subscriptionId, sub.id),
            eq(receipts.status, 'held'),
          ),
        )
        .orderBy(asc(receipts.id))
        .limit(1),
    () =>
      db
        .select({ receiptId: receipts.id, number: receipts.number, requestId: approvalRequests.id })
        .from(approvalRequests)
        .innerJoin(
          receipts,
          and(
            eq(receipts.organizationId, approvalRequests.organizationId),
            eq(receipts.id, approvalRequests.subjectId),
          ),
        )
        .where(
          and(
            eq(approvalRequests.organizationId, organizationId),
            eq(approvalRequests.actionKey, 'finance.receipt.reverse'),
            eq(approvalRequests.status, 'pending'),
            gt(approvalRequests.expiresAt, sql`now()`),
            eq(receipts.subscriptionId, sub.id),
          ),
        )
        .orderBy(asc(approvalRequests.id))
        .limit(1),
    () => pendingRequestId(db, organizationId, END_ACTION, subject),
    () => pendingRequestId(db, organizationId, RESCHEDULE_ACTION, subject),
  ])
  return {
    number: sub.number,
    status: sub.status,
    kind,
    money,
    heldReceipt: held ?? null,
    waitingReversal: reversal ?? null,
    waitingEnd: waiting !== null && waiting !== ownRequestId ? waiting : null,
    waitingReschedule: reschedule,
  }
}

/** CONFLICT with the first blocker's reason and words. */
export function blockerConflict(b: EndBlocker) {
  return conflict(b.reason, b.message, {
    ...(b.receiptId && { receiptId: b.receiptId }),
    ...(b.requestId && { requestId: b.requestId }),
  })
}
