import type { RescheduleBlocker, SubscriptionMoney } from '@vento/shared'
import type { DbOrTx } from '@/db/client'
import { type RescheduleFacts, rescheduleFacts, subscriptionMoney } from '@/modules/payments/seam'
import type { SubscriptionRecord } from '../subscription-access'
import { rescheduleBlockerFacts, rescheduleBlockersFrom } from './blockers'

// One sale's reschedule state (Sales slice 8 plan §5): the money read, Payments' reschedule facts
// (live rows with what's paid, what would be voided and moved, the counted receipts, earlier
// reschedules) and the blockers. Read lock-free by the sheet, and under the subscription lock by
// the request and the approval.

export type RescheduleState = {
  money: SubscriptionMoney
  facts: RescheduleFacts
  blockers: RescheduleBlocker[]
}

export async function rescheduleState(
  db: DbOrTx,
  organizationId: string,
  sub: Pick<SubscriptionRecord, 'id' | 'number' | 'status' | 'currency'>,
  today: string,
  ownRequestId: string | null = null,
): Promise<RescheduleState> {
  const money = (await subscriptionMoney(db, organizationId, [sub], today)).get(sub.id)
  if (!money) throw new Error('rescheduleState: no money read for the subscription')
  const facts = await rescheduleFacts(db, { organizationId }, sub, today)
  const blockers = rescheduleBlockersFrom(
    await rescheduleBlockerFacts(db, organizationId, sub, money, facts.lines, ownRequestId),
  )
  return { money, facts, blockers }
}
