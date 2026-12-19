import { type FinanceHome, REFUND_STATUS_LABELS, type RefundDueRow } from '@vento/shared'
import { compactNaira } from '@/features/projects/costs/money-words'
import { amountText } from '@/features/sales/home/sales-home-words'
import type { HomeQueueItem } from '@/features/shell/home-queue'
import { daysAgoInLagos, formatDayMonth } from '@/lib/format'

/* Finance home copy (payments spec *Role homes*, Sales slice 7 plan §6). */

export const FINANCE_QUEUE_COPY = {
  title: 'Your queue',
  oldestFirst: 'Oldest first',
  empty: 'No refunds to pay. You’re clear for today.',
  loadError: 'Your queue couldn’t load. Check your connection and try again.',
  action: 'Record refund payment',
  showAll: (n: number) => `Show all ${n.toLocaleString('en-NG')}`,
} as const

/**
 * *Collected this month* (the MD's tile): "₦184m" · "82% of what fell due"; "Nothing fell due
 * this month" when no live row did; "No receipts yet" before the first.
 */
export function collectedTileWords(collected: FinanceHome['collected']): {
  value: string
  detail: string
} {
  const value = compactNaira(collected.amountNgn)
  if (collected.paidOfDuePercent !== null) {
    return { value, detail: `${collected.paidOfDuePercent}% of what fell due` }
  }
  return {
    value,
    detail: collected.count === 0 ? 'No receipts yet' : 'Nothing fell due this month',
  }
}

/** A refund untouched for 30 days or more reads rose (late); younger ones amber. */
const LATE_DAYS = 30

export type RefundQueueRow = HomeQueueItem & { subscriptionId: string }

/**
 * "Refund due · SUB-0098" · "Femi Adebayo · Lekki Pearl C-12 · ₦13,800,000.00 left of
 * ₦23,800,000.00" · "Since 20 Nov" → **Record refund payment**. Oldest first (the server's order).
 */
export function refundQueueRows(
  rows: readonly RefundDueRow[],
  now: Date = new Date(),
): RefundQueueRow[] {
  return rows.map((r) => {
    const left = amountText(r.outstanding, r.currency)
    const money =
      r.outstanding === r.due ? left : `${left} left of ${amountText(r.due, r.currency)}`
    const late = daysAgoInLagos(`${r.recordedOn}T12:00:00Z`, now) >= LATE_DAYS
    return {
      key: `refund-${r.refundId}`,
      subscriptionId: r.subscriptionId,
      title: `Refund due · ${r.subscriptionNumber}`,
      meta: `${r.buyerName} · ${r.projectName} ${r.unitNumber} · ${money}`,
      due: {
        text: `Since ${formatDayMonth(r.recordedOn)}`,
        tone: late ? 'rose' : 'amber',
        badge: REFUND_STATUS_LABELS[r.outstanding === r.due ? 'due' : 'part_paid'],
      },
      action: FINANCE_QUEUE_COPY.action,
    }
  })
}
