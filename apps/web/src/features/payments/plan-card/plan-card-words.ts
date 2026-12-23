import {
  type Currency,
  Decimal,
  dueDateText,
  moneyText,
  type SubscriptionMoney,
} from '@vento/shared'

/**
 * "Received ₦29,750,000.00 of ₦89,250,000.00 · 33%"; on an ended sale, whose rows are void and
 * total nothing, "Received ₦28,000,000.00" (the status chip already dates the ending).
 */
export function moneyLine(money: SubscriptionMoney, ended = false): string {
  const c = money.currency as Currency
  if (ended) return `Received ${moneyText(money.received, c)}`
  return `Received ${moneyText(money.received, c)} of ${moneyText(money.contractTotal, c)} · ${money.percentPaid}%`
}

/** "₦9,800,000.00 · 61 days", or null when nothing is overdue. */
export function overdueLine(money: SubscriptionMoney): string | null {
  if (!money.overdue) return null
  const days = money.overdue.days
  return `${moneyText(money.overdue.amount, money.currency as Currency)} · ${days} ${days === 1 ? 'day' : 'days'}`
}

/** "of which ₦6,000,000.00 held for AML review", or null when none is held. */
export function heldLine(money: SubscriptionMoney): string | null {
  if (new Decimal(money.held).lte(0)) return null
  return `of which ${moneyText(money.held, money.currency as Currency)} held for AML review`
}

/** "Credit ₦5,600,000.00 kept": paid beyond the total or on no row, or null. */
export function creditLine(money: SubscriptionMoney): string | null {
  if (new Decimal(money.credit).lte(0)) return null
  return `Credit ${moneyText(money.credit, money.currency as Currency)} kept`
}

/**
 * The plan's line, with "· rescheduled 20 Dec 2026" once a reschedule was approved (Sales slice 8
 * plan §6). The plan's own months (as sold) stay; the new count shows in the rows.
 */
export function planHeaderLine(planLine: string, rescheduledOn: string | null): string {
  return rescheduledOn ? `${planLine} · rescheduled ${dueDateText(rescheduledOn)}` : planLine
}
