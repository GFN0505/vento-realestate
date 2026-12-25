import { z } from 'zod'
import { currency, id, isoDate } from '../common/schemas'
import { cashTile } from '../ledger/views'
import { overdueTotals } from '../sales/overdue-schema'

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
   * Finance slice 4 owner Q6: Home's *Cash, all companies*, the overview's Cash read. Absent
   * without `finance.ledger`, for members limited to projects, with ?project= (cash is company
   * data, decision 0073) and when no company in scope has started.
   */
  cash: cashTile.optional(),
})
export type FinanceHome = z.infer<typeof financeHome>
