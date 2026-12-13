import { type Currency, moneyText, type SubscriptionMoney } from '@vento/shared'

/** "Received ₦29,750,000.00 of ₦89,250,000.00 · 33%". */
export function moneyLine(money: SubscriptionMoney): string {
  const c = money.currency as Currency
  return `Received ${moneyText(money.received, c)} of ${moneyText(money.contractTotal, c)} · ${money.percentPaid}%`
}

/** "₦9,800,000.00 · 61 days", or null when nothing is overdue. */
export function overdueLine(money: SubscriptionMoney): string | null {
  if (!money.overdue) return null
  const days = money.overdue.days
  return `${moneyText(money.overdue.amount, money.currency as Currency)} · ${days} ${days === 1 ? 'day' : 'days'}`
}
