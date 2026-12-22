import {
  CURRENCY_SYMBOLS,
  type Currency,
  Decimal,
  dueDateText,
  FX_RATE_SOURCE_LABELS,
  type FxRateSource,
  moneyText,
  SUBSCRIPTION_STATUS_LABELS,
  SUBSCRIPTION_STATUS_TONES,
  type SubscriptionStatus,
} from '@vento/shared'
import type { SubscriptionsChip } from './subscriptions-search'

/* Subscriptions' words (spec *UI copy*, Subscriptions list and Subscription). */

export const SUBSCRIPTIONS_COPY = {
  title: 'Subscriptions',
  newSubscription: 'New subscription',
  search: 'Search SUB, buyer or unit',
  empty: "No subscriptions yet. A subscription records a buyer's unit, price and payment plan.",
  filteredEmpty: 'No subscriptions match these filters.',
  clearFilters: 'Clear filters',
  loadError: "Subscriptions couldn't load. Check your connection and try again.",
  detailError: "This subscription couldn't load. Check your connection and try again.",
  notFound: "This subscription doesn't exist, or you can't see it.",
  /** The Ready to allocate chip with nothing in it (plan §6). */
  readyEmpty: (thresholdPercent: number) =>
    `No sales are ready for allocation. They appear here once a buyer has paid ${thresholdPercent}% and their KYC is verified.`,
} as const

export const CHIPS: readonly { value: 'all' | SubscriptionsChip; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'offered', label: 'Offered' },
  { value: 'active', label: 'Active' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'completed', label: 'Completed' },
  { value: 'ended', label: 'Ended' },
  { value: 'ready_to_allocate', label: 'Ready to allocate' },
]

/** Slice 7: Finance's chip (Finance view, with `finance`): ended sales with refund still to pay. */
/** "Refund due · 2"; just "Refund due" while the count loads or when none are due. */
export function refundDueChip(count: number | null) {
  return { value: 'refund_due', label: count ? `Refund due · ${count}` : 'Refund due' } as const
}

export const REFUND_DUE_EMPTY =
  'No refunds to pay. A refund appears here when a sale ends with money received.'

/**
 * Offered amber, Active blue, Completed emerald, Lapsed slate, Cancelled and Defaulted rose; a
 * sale with a current allocation reads "Active · Allocated" (slice 6).
 */
export function statusBadge(status: SubscriptionStatus, allocated = false) {
  const label = SUBSCRIPTION_STATUS_LABELS[status]
  return {
    tone: SUBSCRIPTION_STATUS_TONES[status],
    label: allocated ? `${label} · Allocated` : label,
  }
}

/** "1 subscription", "12 subscriptions". */
export function subscriptionsCount(n: number): string {
  return `${n.toLocaleString('en-NG')} ${n === 1 ? 'subscription' : 'subscriptions'}`
}

/** "≈ ₦82,320,000.00": the naira beside a foreign price; null for naira. */
export function ngnBeside(currency: Currency, amountNgn: string): string | null {
  return currency === 'NGN' ? null : `≈ ${moneyText(amountNgn, 'NGN')}`
}

/** "₦1,960/£ · CBN · 7 Dec 2026". */
export function rateWords(
  currency: Currency,
  fx: { rate: string; source: FxRateSource; date: string },
): string {
  const rate = moneyText(fx.rate, 'NGN').replace(/\.00$/, '')
  return `${rate}/${CURRENCY_SYMBOLS[currency]} · ${FX_RATE_SOURCE_LABELS[fx.source]} · ${dueDateText(fx.date)}`
}

/** "Offer until 14 Dec 2026", or what the money says for an offer. */
export function offerUntilWords(validUntil: string): string {
  return `Offer until ${dueDateText(validUntil)}`
}

/**
 * Total payable on a subscription: its contract price and its charges (fees), in its currency,
 * the same sum the stored schedule makes (subscription-totals.test.ts on the API).
 */
export function totalPayable(s: {
  lines: { contractPrice: string }
  charges: readonly { amount: string }[]
}): { fees: string; total: string } {
  const fees = s.charges.reduce((sum, c) => sum.plus(c.amount), new Decimal(0))
  return { fees: fees.toFixed(2), total: fees.plus(s.lines.contractPrice).toFixed(2) }
}
