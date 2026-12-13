import { type Currency, moneyText, type SubscriptionDetail } from '@vento/shared'

/** "24 months · deposit ₦25,500,000.00", or "Outright · paid in full with the deposit". */
export function planLine(s: Pick<SubscriptionDetail, 'lines' | 'plan' | 'currency'>): string {
  const deposit = moneyText(s.plan.depositAmount, s.currency as Currency)
  if (s.plan.months === 0) return `${s.lines.planName} · paid in full with the deposit`
  // A plan named for its length ("12 months") isn't followed by "12 months" again.
  const months = `${s.plan.months} months`
  const name = s.lines.planName === months ? months : `${s.lines.planName} · ${months}`
  return `${name} · deposit ${deposit}`
}
