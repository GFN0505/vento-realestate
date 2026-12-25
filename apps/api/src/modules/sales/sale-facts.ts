import type {
  Currency,
  EndKind,
  EndReason,
  FxRateSource,
  SubscriptionDetail,
  SubscriptionStatus,
} from '@vento/shared'
import type { ServiceContext } from '@/access/context'
import { getSubscription } from './subscriptions-read'

// A sale's facts for Ask (brick 2, plan §2): the sale page's own read (`getSubscription`, its
// scope, its money and its reschedule state), picked field by field. Never the buyer, the agent,
// who extended the offer or why, the discount note, the reservations' makers, letters' issuers or
// the ending's free-text note: Ask names none of them. A parity test holds every figure to the
// page's.

export type SaleFactsForAsk = {
  id: string
  /** "SUB-0044". */
  reference: string
  status: SubscriptionStatus
  unit: { id: string; number: string; typeName: string }
  project: { id: string; name: string }
  entity: { id: string; name: string }
  currency: Currency
  contractPrice: string
  /** The naira equivalent the page shows beside a foreign contract price (`≈`). */
  contractPriceNgn: string
  fx: { rate: string; source: FxRateSource; date: string } | null
  plan: { name: string; months: number; depositAmount: string; firstInstalmentOn: string | null }
  subscribedOn: string
  offerValidUntil: string
  imported: boolean
  allocated: boolean
  /** In the plan's currency, as the page's money card. */
  money: {
    contractTotal: string
    received: string
    balance: string
    percentPaid: number
    credit: string
    held: string
    fullyPaid: boolean
    nextDue: { dueOn: string; amount: string } | null
    overdue: { amount: string; oldestDueOn: string; days: number } | null
    refund: { due: string; refunded: string; outstanding: string } | null
  }
  /** "rescheduled 18 Dec 2026" and how often; null when never (or without Finance). */
  rescheduled: { count: number; lastOn: string } | null
  /** The schedule's version: 1, then one more per reschedule. Not the row's edit version. */
  scheduleVersion: number
  waitingForApproval: { ending: boolean; reschedule: boolean }
  /** How it ended (the reason is a code; its label is the caller's); null while it hasn't. */
  ended: { kind: EndKind; reason: EndReason; endedOn: string } | null
}

type ReadCtx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'features'>

/** The facts, from the page's detail: only the fields above, copied, never spread. */
export function saleFactsOf(d: SubscriptionDetail): SaleFactsForAsk {
  const m = d.money
  return {
    id: d.id,
    reference: d.number,
    status: d.status,
    unit: { id: d.unit.id, number: d.unit.number, typeName: d.unitTypeName },
    project: { id: d.project.id, name: d.project.name },
    entity: { id: d.entityId, name: d.entityName },
    currency: d.currency,
    contractPrice: d.contractPrice,
    contractPriceNgn: d.contractPriceNgn,
    fx: d.lines.fx && { rate: d.lines.fx.rate, source: d.lines.fx.source, date: d.lines.fx.date },
    plan: {
      name: d.lines.planName,
      months: d.plan.months,
      depositAmount: d.plan.depositAmount,
      firstInstalmentOn: d.plan.firstInstalmentOn,
    },
    subscribedOn: d.subscribedOn,
    offerValidUntil: d.offerValidUntil,
    imported: d.imported,
    allocated: d.allocated,
    money: {
      contractTotal: m.contractTotal,
      received: m.received,
      balance: m.balance,
      percentPaid: m.percentPaid,
      credit: m.credit,
      held: m.held,
      fullyPaid: m.fullyPaid,
      nextDue: m.nextDue && { dueOn: m.nextDue.dueOn, amount: m.nextDue.amount },
      overdue: m.overdue && {
        amount: m.overdue.amount,
        oldestDueOn: m.overdue.oldestDueOn,
        days: m.overdue.days,
      },
      refund: m.refund && {
        due: m.refund.due,
        refunded: m.refund.refunded,
        outstanding: m.refund.outstanding,
      },
    },
    rescheduled: d.rescheduled && { count: d.rescheduled.count, lastOn: d.rescheduled.lastOn },
    scheduleVersion: (d.rescheduled?.count ?? 0) + 1,
    waitingForApproval: { ending: d.pendingEnd !== null, reschedule: d.pendingReschedule !== null },
    ended: d.ending && { kind: d.ending.kind, reason: d.ending.reason, endedOn: d.ending.endedOn },
  }
}

/**
 * The sale's facts as its page shows them to this person: NOT_FOUND outside their company and
 * project limits or in another organization, exactly as the page.
 */
export async function saleFactsForAsk(
  ctx: ReadCtx,
  id: string,
  today?: string,
): Promise<SaleFactsForAsk> {
  return saleFactsOf(await getSubscription(ctx, id, today))
}
