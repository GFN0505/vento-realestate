import {
  type BillDueRow,
  Decimal,
  type FinanceHome,
  foreignNairaWords,
  moneyText,
  type RefundDueRow,
  unmatchedQueueMessage,
  type WhtDueRow,
} from '@vento/shared'
import { daysAgoInLagos, formatDayMonth } from '@vento/ui/lib/format'
import { compactNaira } from '@/features/projects/costs/money-words'
import { amountText } from '@/features/sales/home/sales-home-words'
import type { HomeQueueItem } from '@/features/shell/home-queue'
import { bankQueueRows, type PaidTwiceQueueRow, type TransfersQueueRow } from './bank-home-rows'

/* Finance home copy (payments spec *Role homes*, Sales slice 7 plan §6). */

export const FINANCE_QUEUE_COPY = {
  title: 'Your queue',
  oldestFirst: 'Oldest first',
  empty: 'No refunds to pay. You’re clear for today.',
  emptyWithBills: 'No refunds or bills to pay. You’re clear for today.',
  emptyWithTaxes: 'No refunds, bills or WHT to pay. You’re clear for today.',
  remit: 'Record remittance',
  review: 'Review payments',
  unmatchedMeta: "Paystack payments we couldn't place for certain",
  unmatchedDue: 'Waiting',
  bankOnlyMeta: "Bank statement credits we couldn't place for certain",
  matchLines: 'Match lines',
  allTaxes: 'All WHT to remit',
  dueFirst: 'Sorted by due date',
  pay: 'Pay',
  allBills: (n: number) => `All ${n.toLocaleString('en-NG')} bills to pay`,
  allRefunds: (n: number) => `All ${n.toLocaleString('en-NG')} refunds due`,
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

export type RefundQueueRow = HomeQueueItem & {
  kind: 'refund'
  subscriptionId: string
  /** The day it's sorted by beside bills: the day the sale ended. */
  on: string
}

/**
 * "Refund due · SUB-0098" · "₦13,800,000.00 left of ₦23,800,000.00 · Femi Adebayo · Lekki Pearl
 * C-12" · "Ended 20 Nov" → **Record refund payment**. What's left leads; "left of" says it is part
 * paid, so the row carries no badge at either width. Oldest first (the server's order).
 */
export function refundQueueRows(
  rows: readonly RefundDueRow[],
  now: Date = new Date(),
): RefundQueueRow[] {
  return rows.map((r) => {
    const left = `${amountText(r.outstanding, r.currency)} left`
    const money = new Decimal(r.outstanding).eq(r.due)
      ? `${amountText(r.outstanding, r.currency)} to refund`
      : `${left} of ${amountText(r.due, r.currency)}`
    const late = daysAgoInLagos(`${r.recordedOn}T12:00:00Z`, now) >= LATE_DAYS
    return {
      kind: 'refund',
      key: `refund-${r.refundId}`,
      subscriptionId: r.subscriptionId,
      on: r.recordedOn,
      title: `Refund due · ${r.subscriptionNumber}`,
      meta: `${money} · ${r.buyerName} · ${r.projectName} ${r.unitNumber}`,
      due: { text: `Ended ${formatDayMonth(r.recordedOn)}`, tone: late ? 'rose' : 'amber' },
      action: FINANCE_QUEUE_COPY.action,
    }
  })
}

export type BillQueueRow = HomeQueueItem & { kind: 'bill'; billId: string; on: string }

/**
 * Bills to pay (Finance slice 9): "Pay BILL-0002 · Lagos Roofing Co." · "₦26,875,000.00 ·
 * Victoria Gardens Dev. Ltd" · "Due 9 Jan 2027" (amber) or "12 days overdue" (rose) → **Pay**.
 * What's left, never the total: a part-paid bill names the rest.
 */
export function billQueueRows(rows: readonly BillDueRow[]): BillQueueRow[] {
  return rows.map((b) => ({
    kind: 'bill',
    key: `bill-${b.billId}`,
    billId: b.billId,
    on: b.dueDate,
    title: `Pay ${b.number} · ${b.vendorName}`,
    meta: `${moneyText(b.outstanding, 'NGN')} · ${b.companyName}`,
    due: { text: b.dueWords, tone: b.overdue ? 'rose' : 'amber' },
    action: FINANCE_QUEUE_COPY.pay,
  }))
}

export type WhtQueueRow = HomeQueueItem & { kind: 'wht'; key: string; row: WhtDueRow; on: string }

/**
 * WHT to remit (Finance slice 10): "Remit December WHT · ₦892,000.00 to the NRS" · "Victoria
 * Gardens Dev. Ltd" · "Due 21 Jan 2027" (amber) or "3 days overdue" (rose) → **Record
 * remittance**, on Taxes with the sheet open on that tax office and month.
 */
export function whtQueueRows(rows: readonly WhtDueRow[]): WhtQueueRow[] {
  return rows.map((w) => ({
    kind: 'wht',
    key: `wht-${w.key.entityId}-${w.key.month}-${w.key.state ?? 'nrs'}`,
    row: w,
    on: w.dueOn,
    title: w.label,
    meta: w.companyName,
    due: { text: w.dueWords, tone: w.overdue ? 'rose' : 'amber' },
    action: FINANCE_QUEUE_COPY.remit,
  }))
}

export type UnmatchedQueueRow = HomeQueueItem & {
  kind: 'unmatched'
  on: string
  /** Only bank statement lines wait: the link opens that list (slice 14). */
  source?: 'statement'
}

/**
 * Where they came from (Finance slice 14): "3 Paystack, 6 bank lines", "6 bank lines", or
 * slice 12's words while only Paystack's are counted.
 */
export function unmatchedMeta(u: NonNullable<FinanceHome['unmatched']>): string {
  if (!u.bankLines) return FINANCE_QUEUE_COPY.unmatchedMeta
  const lines = `${u.bankLines} bank ${u.bankLines === 1 ? 'line' : 'lines'}`
  return u.paystack ? `${u.paystack} Paystack, ${lines}` : lines
}

/**
 * Unmatched money in (Finance slice 12): "2 payments in Unmatched money in · ₦3,100,000.00" ·
 * "Paystack payments we couldn't place for certain" · "Waiting" → **Review
 * payments**. Money already taken that nobody has placed leads the queue.
 */
export function unmatchedQueueRow(
  unmatched: NonNullable<FinanceHome['unmatched']>,
): UnmatchedQueueRow {
  const row = {
    kind: 'unmatched' as const,
    key: 'unmatched',
    on: '',
    title: unmatchedQueueMessage(unmatched.count, unmatched.naira),
    meta: unmatchedMeta(unmatched),
    due: { text: FINANCE_QUEUE_COPY.unmatchedDue, tone: 'amber' as const },
    action: FINANCE_QUEUE_COPY.review,
  }
  // Only bank lines wait: they're lines to match, not payments ("4 bank lines to match").
  if (!unmatched.bankLines || unmatched.paystack) return row
  const n = unmatched.bankLines
  const lines = `${n} bank ${n === 1 ? 'line' : 'lines'} to match`
  return {
    ...row,
    title: new Decimal(unmatched.naira).gt(0)
      ? `${lines} · ${moneyText(unmatched.naira, 'NGN')}`
      : lines,
    meta: FINANCE_QUEUE_COPY.bankOnlyMeta,
    action: FINANCE_QUEUE_COPY.matchLines,
    source: 'statement',
  }
}

/**
 * One queue, by date (DESIGN-NOTES: due date, then impact): Unmatched money in first (slice 12),
 * then transfers buyers told us about and sales that may be paid twice (B4), then refunds by the day their sale ended, bills and WHT by their due date, each list keeping
 * the server's order within a day.
 */
export function financeQueueRows(
  home: Pick<FinanceHome, 'refundsDue' | 'billsDue' | 'whtDue' | 'unmatched'> &
    Partial<Pick<FinanceHome, 'transfersToCheck' | 'paidTwice'>>,
  now: Date = new Date(),
): (
  | RefundQueueRow
  | BillQueueRow
  | WhtQueueRow
  | UnmatchedQueueRow
  | TransfersQueueRow
  | PaidTwiceQueueRow
)[] {
  const rows = [
    ...refundQueueRows(home.refundsDue, now),
    ...billQueueRows(home.billsDue ?? []),
    ...whtQueueRows(home.whtDue ?? []),
  ].sort((a, b) => a.on.localeCompare(b.on))
  const first = home.unmatched ? [unmatchedQueueRow(home.unmatched)] : []
  return [...first, ...bankQueueRows(home), ...rows]
}

export const CASH_TILE_COPY = {
  /** With a project picked, before **Show all projects**. */
  perCompany: 'Cash is per company.',
  showAllProjects: 'Show all projects',
  byProject: 'Cash is per company. Your access is by project.',
  notStarted: 'Shows once the books start',
  /** With one company picked: the label names no companies. */
  oneCompany: 'Cash',
} as const

const count = (n: number, one: string, many: string) =>
  `${n.toLocaleString('en-NG')} ${n === 1 ? one : many}`

export type CashTileWords = {
  value: string
  detail: string
  /** Amber, under the detail: "Posting stopped for Victoria Gardens Dev. Ltd". */
  warning: string | null
  /** With a project picked: the detail offers **Show all projects**. */
  showAllProjects: boolean
}

/**
 * *Cash, all companies* (Finance slice 4, owner Q6): "₦1.27bn" · "4 accounts" (a foreign
 * currency's own amount after it), then the companies not in it ("3 companies not started");
 * a company whose posting stopped is the amber line. Absent with a project picked (said so,
 * with **Show all projects**) and before any company's books start.
 */
export function cashTileWords(
  cash: FinanceHome['cash'],
  context: { project: boolean; projectLimited: boolean },
): CashTileWords {
  if (!cash) {
    const detail = context.project
      ? CASH_TILE_COPY.perCompany
      : context.projectLimited
        ? CASH_TILE_COPY.byProject
        : CASH_TILE_COPY.notStarted
    return { value: '—', detail, warning: null, showAllProjects: context.project }
  }
  const accounts = count(cash.accounts, 'account', 'accounts')
  const foreign = cash.byCurrency
    .filter((c) => c.currency !== 'NGN')
    .map((c) => `${moneyText(c.amount, c.currency)} ${foreignNairaWords(c)}`)
  const [first, ...rest] = cash.notStarted
  const notStarted = !first
    ? []
    : rest.length === 0
      ? [`${first.name} not started`]
      : [`${count(cash.notStarted.length, 'company', 'companies')} not started`]
  const stopped = cash.unfinished.filter((u) => u.state === 'stopped')
  const warning =
    stopped.length === 0
      ? null
      : stopped.length === 1
        ? `Posting stopped for ${stopped[0]?.name}`
        : `Posting stopped for ${count(stopped.length, 'company', 'companies')}`
  return {
    value: compactNaira(cash.amountNgn),
    detail: [accounts, ...foreign, ...notStarted].join(' · '),
    warning,
    showAllProjects: false,
  }
}
