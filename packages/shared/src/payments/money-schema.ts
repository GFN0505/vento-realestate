import { z } from 'zod'
import { currency, id, isoDate } from '../common/schemas'
import { INSTALMENT_STATUSES, OVERDUE_BUCKETS, SCHEDULE_VOID_REASONS } from './catalog'

// The money read model (decision 0042, payments plan §2): `subscriptionMoney`, the only way
// anyone reads what a subscription has been paid. Amounts in the plan's currency.

const amount = z.string().regex(/^-?\d{1,14}\.\d{2}$/)

export const subscriptionMoney = z.object({
  subscriptionId: id,
  currency,
  /** Contract price plus charges: the live rows of the newest schedule version. */
  contractTotal: amount,
  /** Counted allocations plus credit (held cash counts; reversed receipts don't). */
  received: amount,
  balance: amount,
  /** Paid beyond the total, or not allocated to a row. */
  credit: amount,
  /** Of `received`, cash held for AML review (it counts; no receipt has gone out yet). */
  held: amount,
  /** Rounded down; 100 only when fully paid. */
  percentPaid: z.number().int().min(0).max(100),
  /**
   * `percentPaid` with held AML cash left out, rounded down the same way: what Sales' allocation
   * threshold is compared with (slice 6, question 1).
   */
  clearedPercentPaid: z.number().int().min(0).max(100),
  depositAmount: amount,
  depositReceived: amount,
  /** The deposit row alone; charges due with it don't count. */
  depositPaid: z.boolean(),
  nextDue: z.object({ dueOn: isoDate, amount }).nullable(),
  overdue: z
    .object({
      amount,
      oldestDueOn: isoDate,
      days: z.number().int().min(1),
      bucket: z.enum(OVERDUE_BUCKETS),
    })
    .nullable(),
  fullyPaid: z.boolean(),
  /**
   * Slice 7: an ended sale's refund (null otherwise). `kept` + `due` = received; `credit` then
   * reads 0 (what isn't kept is owed back as the refund).
   */
  refund: z.object({ due: amount, kept: amount, refunded: amount, outstanding: amount }).nullable(),
})
export type SubscriptionMoney = z.infer<typeof subscriptionMoney>

export const scheduleLine = z.object({
  id,
  position: z.number().int().min(1),
  kind: z.enum(['deposit', 'charge', 'instalment']),
  instalmentNumber: z.number().int().nullable(),
  label: z.string(),
  dueOn: isoDate,
  amount,
  currency,
  paid: amount,
  status: z.enum(INSTALMENT_STATUSES),
  /** The paid part of a row a reschedule split ("Instalment 3 · part", decision 0054). */
  part: z.boolean(),
  /** Why a void row is void; null while live. */
  voidReason: z.enum(SCHEDULE_VOID_REASONS).nullable(),
})
export type ScheduleLine = z.infer<typeof scheduleLine>

/**
 * The current schedule: every row but those a reschedule replaced (decision 0053). Rows voided
 * because the sale lapsed or ended still show, as the schedule the sale ended on.
 */
export function currentScheduleLines<T extends Pick<ScheduleLine, 'voidReason'>>(
  lines: readonly T[],
): T[] {
  return lines.filter((l) => l.voidReason !== 'rescheduled')
}
