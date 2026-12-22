import {
  Decimal,
  type EndKind,
  RESCHEDULE_WORDS,
  type RescheduleBlocker,
  type RescheduleLine,
  receiptRef,
  rescheduleRefusal,
  type SubscriptionMoney,
  type SubscriptionStatus,
  subscriptionRef,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { approvalRequests } from '@/db/schema'
import { conflict } from '@/lib/errors'
import { endFacts } from '../ending/blockers'

// What's in the way of a reschedule (Sales slice 8 plan §5, spec *Blockers*), in the order
// checked: the status; nothing left, only fees left (plan question 1) or the deposit unpaid (the
// schedule function's own rule, `rescheduleRefusal`); cash held for AML review; a receipt
// reversal, an ending or a reschedule waiting for approval. The same facts are read when the
// sheet opens, on send and on approval. Staff words only: the buyer never sees these.

export type RescheduleBlockerFacts = {
  number: number
  status: SubscriptionStatus
  money: SubscriptionMoney
  lines: readonly RescheduleLine[]
  heldReceipt: { id: string; number: number | null } | null
  waitingReversal: { receiptId: string; number: number | null; requestId: string } | null
  waitingEnd: { requestId: string; kind: EndKind } | null
  waitingReschedule: string | null
}

const block = (
  reason: RescheduleBlocker['reason'],
  message: string,
  ids: { receiptId?: string; requestId?: string } = {},
): RescheduleBlocker => ({
  reason,
  message,
  receiptId: ids.receiptId ?? null,
  requestId: ids.requestId ?? null,
})

const REFUSAL_WORDS = {
  nothing_left: RESCHEDULE_WORDS.blockers.nothingLeft,
  only_charges_left: RESCHEDULE_WORDS.blockers.onlyChargesLeft,
  deposit_unpaid: RESCHEDULE_WORDS.blockers.depositUnpaid,
} as const

/** Every blocker that holds, in order; the first is the one shown. Pure. */
export function rescheduleBlockersFrom(f: RescheduleBlockerFacts): RescheduleBlocker[] {
  const out: RescheduleBlocker[] = []
  const ref = subscriptionRef(f.number)
  if (f.status !== 'active') {
    out.push(block('not_active', RESCHEDULE_WORDS.blockers.notActive(ref)))
  } else {
    // Only an active sale's rows say anything: an ended sale has none live.
    const refusal = rescheduleRefusal(f.lines)
    if (refusal) out.push(block(refusal, REFUSAL_WORDS[refusal](ref)))
  }
  if (new Decimal(f.money.held).gt(0)) {
    const number = f.heldReceipt?.number
    out.push(
      block(
        'cash_held',
        RESCHEDULE_WORDS.blockers.cashHeld(
          f.money.held,
          f.money.currency,
          number ? receiptRef(number) : null,
        ),
        { receiptId: f.heldReceipt?.id },
      ),
    )
  }
  if (f.waitingReversal) {
    const number = f.waitingReversal.number
    out.push(
      block(
        'reversal_waiting',
        RESCHEDULE_WORDS.blockers.reversalWaiting(number ? receiptRef(number) : null),
        { receiptId: f.waitingReversal.receiptId, requestId: f.waitingReversal.requestId },
      ),
    )
  }
  if (f.waitingEnd) {
    out.push(
      block('end_waiting', RESCHEDULE_WORDS.blockers.endWaiting(f.waitingEnd.kind, ref), {
        requestId: f.waitingEnd.requestId,
      }),
    )
  }
  if (f.waitingReschedule) {
    out.push(
      block('reschedule_waiting', RESCHEDULE_WORDS.blockers.rescheduleWaiting(ref), {
        requestId: f.waitingReschedule,
      }),
    )
  }
  return out
}

/** The kind of the ending waiting on the sale, for "A default is waiting…". */
async function endKindOf(db: DbOrTx, organizationId: string, requestId: string): Promise<EndKind> {
  const [row] = await db
    .select({ payload: approvalRequests.payload })
    .from(approvalRequests)
    .where(
      and(eq(approvalRequests.organizationId, organizationId), eq(approvalRequests.id, requestId)),
    )
  const kind = (row?.payload as { kind?: EndKind } | undefined)?.kind
  return kind === 'defaulted' ? 'defaulted' : 'cancelled'
}

/**
 * The facts behind the blockers, read under whatever lock the caller holds. Held cash and the
 * waiting reversal, ending and reschedule are read exactly as the ending reads them (`endFacts`,
 * which also gives the ending its new blocker). `ownRequestId`: the request now being approved,
 * which is not "a reschedule already waiting".
 */
export async function rescheduleBlockerFacts(
  db: DbOrTx,
  organizationId: string,
  sub: { id: string; number: number; status: SubscriptionStatus },
  money: SubscriptionMoney,
  lines: readonly RescheduleLine[],
  ownRequestId: string | null = null,
): Promise<RescheduleBlockerFacts> {
  const ending = await endFacts(db, organizationId, sub, 'cancelled', money)
  const waitingEnd = ending.waitingEnd
    ? { requestId: ending.waitingEnd, kind: await endKindOf(db, organizationId, ending.waitingEnd) }
    : null
  const waiting = ending.waitingReschedule
  return {
    number: sub.number,
    status: sub.status,
    money,
    lines,
    heldReceipt: ending.heldReceipt,
    waitingReversal: ending.waitingReversal,
    waitingEnd,
    waitingReschedule: waiting !== null && waiting !== ownRequestId ? waiting : null,
  }
}

/**
 * CONFLICT with the blocker's reason and words. A reschedule already waiting is the engine's
 * `approval_pending` (one pending request per sale), in this action's words.
 */
export function rescheduleBlockerConflict(b: RescheduleBlocker) {
  const ids = {
    ...(b.receiptId && { receiptId: b.receiptId }),
    ...(b.requestId && { requestId: b.requestId }),
  }
  if (b.reason === 'reschedule_waiting') return conflict('approval_pending', b.message, ids)
  return conflict(b.reason, b.message, ids)
}
