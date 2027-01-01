import { z } from 'zod'
import { currency, id, isoDate } from '../common/schemas'
import { cashTile } from '../ledger/views'
import { overdueTotals } from '../sales/overdue-schema'
import { whtDueRow } from '../taxes/taxes-schema'

// Finance home (Sales slice 7 plan §5): Finance's *Overdue* tile, the MD's *Collected this month*
// and the *Refund due* queue, all worked out on the server in one round trip over the member's
// companies and projects (and ?entity= / ?project=). Rides the `finance` flag: unavailable
// without it, so the web shows none of it.

const amount = z.string().regex(/^-?\d{1,14}\.\d{2}$/)
const count = z.number().int().min(0)

export const financeHomeInput = z.strictObject({
  entityId: id.optional(),
  /** Outside scope gives empty parts, never an error. */
  projectId: id.optional(),
})

export const refundDueRow = z.object({
  refundId: id,
  subscriptionId: id,
  subscriptionNumber: z.string(),
  buyerName: z.string(),
  unitNumber: z.string(),
  projectName: z.string(),
  currency,
  due: amount,
  outstanding: amount,
  recordedOn: isoDate,
})
export type RefundDueRow = z.infer<typeof refundDueRow>

/**
 * Finance slice 9 plan §5: an approved or part-paid bill due within 7 days of the Lagos today or
 * overdue, for Aisha's queue ("Pay BILL-0002 · Lagos Roofing Co. · ₦26,875,000.00"). NGN only.
 */
export const billDueRow = z.object({
  billId: id,
  number: z.string(),
  vendorName: z.string(),
  companyName: z.string(),
  dueDate: isoDate,
  /** "Due 9 Jan 2027", "Due today", "12 days overdue". */
  dueWords: z.string(),
  overdue: z.boolean(),
  /** The bill's total less what its payments settled. */
  outstanding: amount,
})
export type BillDueRow = z.infer<typeof billDueRow>

export const financeHome = z.object({
  /** The same figures as Sales' Overdue buyers header, over the same scope. */
  overdue: overdueTotals,
  /** Counted receipts received this Lagos month (openings left out), in naira at each rate. */
  collected: z.object({
    amountNgn: amount,
    count,
    /** What fell due this month on live rows, in naira at each sale's own fixed rate. */
    dueThisMonthNgn: amount,
    /** Paid of what fell due this month, rounded down; null when nothing fell due. */
    paidOfDuePercent: z.number().int().min(0).max(100).nullable(),
  }),
  /** Refunds with something still to pay, oldest first (up to 5); Finance create only. */
  refundsDue: z.array(refundDueRow),
  refundsDueMore: count,
  /**
   * Bills to pay (Finance slice 9), by due date then what is left, largest first (up to 5), and
   * how many more. Absent without Finance create or `finance.vendor_bills`, for members limited
   * to projects and with ?project= (bills are company data, slice 8 Q13). A bill with a void
   * waiting for approval is left out.
   */
  billsDue: z.array(billDueRow).max(5).optional(),
  billsDueMore: count.optional(),
  /**
   * WHT to remit (Finance slice 10): periods due within 7 days of the Lagos today or overdue, by
   * due date then amount (up to 5), and how many more. Absent as `billsDue` is, and without
   * `finance.tax`. A period with no due-date rule isn't listed.
   */
  whtDue: z.array(whtDueRow).max(5).optional(),
  whtDueMore: count.optional(),
  /**
   * Finance slice 12: open rows in Unmatched money in and the sum of the naira ones, in the
   * location filter. Absent without Finance view or `finance.paystack`, for members limited to
   * projects, with ?project= (company data) and when there are none.
   */
  unmatched: z
    .object({
      count: count.min(1),
      naira: amount,
      /**
       * Finance slice 14: how many are Paystack's and how many bank statement lines ("3 Paystack,
       * 6 bank lines"), each only with its feature (`finance.paystack`, `finance.bank_import`).
       */
      paystack: count.optional(),
      bankLines: count.optional(),
    })
    .optional(),
  /**
   * Three ways to get paid B3: buyers' "I've sent it" notices waiting for Finance ("2 transfers
   * to check"), how many waited over 3 days, and how many sales reached the limit of waiting
   * notices (their buyer can tell us no more). Absent as `unmatched` is, without
   * `finance.payment_page` and when none wait.
   */
  transfersToCheck: z.object({ count: count.min(1), stale: count, full: count }).optional(),
  /**
   * B3b: open *Paid twice?* checks ("1 sale may have been paid twice"). Company money, so absent
   * for members limited to projects and with ?project=, and when none are open.
   */
  paidTwice: z.object({ count: count.min(1) }).optional(),
  /**
   * Finance slice 4 owner Q6: Home's *Cash, all companies*, the overview's Cash read. Absent
   * without `finance.ledger`, for members limited to projects, with ?project= (cash is company
   * data, decision 0073) and when no company in scope has started.
   */
  cash: cashTile.optional(),
})
export type FinanceHome = z.infer<typeof financeHome>
