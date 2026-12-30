import { z } from 'zod'
import { currency, id, isoDate } from '../common/schemas'
import { cashTile } from '../ledger/views'
import { OVERDUE_BUCKETS } from '../payments/catalog'
import { overdueTotals } from '../sales/overdue-schema'
import { taxesDueTile } from '../taxes/taxes-schema'

// The Finance overview (Finance slice 1, decision 0055 as amended by 0058): one tile per figure,
// over the member's companies and projects, narrowed by ?entity=. A tile whose source isn't
// available to the organization is absent from the output (not null, not zero), and the web draws
// only what arrives. Collected is at each receipt's recorded rate (exact); Owed to you at each
// sale's own fixed rate ("≈" when foreign).

/** A sum over many rows: it may pass numeric(14,2). */
const totalText = z.string().regex(/^\d{1,18}\.\d{2}$/)
const count = z.number().int().min(0)

export const financeOverviewInput = z.strictObject({
  /** The location switcher; outside the member's companies gives empty figures, never an error. */
  entityId: id.optional(),
})
export type FinanceOverviewInput = z.input<typeof financeOverviewInput>

/** Counted receipts (not reversed, openings left out) in one Lagos month. */
export const monthFigure = z.object({
  /** Σ each receipt's naira at its recorded rate. */
  amountNgn: totalText,
  count,
  /** Of `amountNgn`, cash held for review (counted, as on Receipts). */
  heldNgn: totalText,
  /** Per currency in its own money, NGN first, then A–Z. */
  byCurrency: z.array(z.object({ currency, amount: totalText, count })),
})
export type MonthFigure = z.infer<typeof monthFigure>

export const collectedTile = z.object({
  /** From the first of the month to `asOf` (Receipts' month line). */
  thisMonth: monthFigure,
  /** The whole previous Lagos month. */
  lastMonth: monthFigure,
  /** This month per company, largest first; empty with ?entity=. */
  byEntity: z.array(z.object({ entityId: id, name: z.string(), amountNgn: totalText, count })),
})
export type CollectedTile = z.infer<typeof collectedTile>

export const owedTile = z.object({
  /** Overdue + due this week, each sale at its own fixed rate. */
  amountNgnApprox: totalText,
  /** A foreign sale is in it: show "≈". */
  approximate: z.boolean(),
  /** Owed per currency in its own money (overdue + due this week), NGN first, then A–Z. */
  byCurrency: z.array(z.object({ currency, amount: totalText, sales: count })),
  /** Exactly payments' ageing: Sales' Overdue buyers header and Home's *Overdue* tile. */
  overdue: overdueTotals,
  /** Unpaid parts of live rows due from today to 7 days on. */
  dueSoon: overdueTotals,
  /** Distinct buyers with something overdue. */
  buyersLate: count,
  /** The bucket of the earliest overdue date; null when nothing is overdue. */
  oldestBucket: z.enum(OVERDUE_BUCKETS).nullable(),
  /** Per company, largest first; empty with ?entity=. */
  byEntity: z.array(
    z.object({
      entityId: id,
      name: z.string(),
      amountNgnApprox: totalText,
      approximate: z.boolean(),
    }),
  ),
})
export type OwedTile = z.infer<typeof owedTile>

/**
 * Finance slice 8 (plan §5): approved and part-paid bills due within 7 days of the Lagos today or
 * overdue, in naira (bills are NGN). Needs `finance.vendor_bills`; absent without it.
 */
export const youOweTile = z.object({
  amountNgn: totalText,
  count,
  dueThisWeek: z.object({ amountNgn: totalText, count }),
  overdue: z.object({ amountNgn: totalText, count }),
  /** The same bills due after the next 7 days ("₦3.7m more due later"); null when none are. */
  dueLater: z.object({ amountNgn: totalText, count }).nullable(),
  /** Per company, largest first; empty with ?entity=. */
  byEntity: z.array(z.object({ entityId: id, name: z.string(), amountNgn: totalText, count })),
})
export type YouOweTile = z.infer<typeof youOweTile>

/** A signed sum over many rows: a month with more reversed than paid reads below zero. */
const signedTotal = z.string().regex(/^-?\d{1,18}\.\d{2}$/)

/**
 * Finance slice 9 plan §5 (decision 0072): cash out on bills, from the ledger. Bank credits on
 * bill-payment entries less the bank debits of their reversals, by entry date in the Lagos month,
 * in naira (bills are NGN). Needs `finance.vendor_bills` and `finance.ledger`; absent without
 * either and for members limited to projects.
 */
export const spentTile = z.object({
  /** From the first of this month to `asOf`. */
  amountNgn: signedTotal,
  /** The whole previous Lagos month. */
  lastMonthNgn: signedTotal,
  /** Payments dated this month that aren't reversed. */
  count,
  /** WHT kept back on the same entries this month (credits to 2310 and 2315, less reversals). */
  whtNgn: signedTotal,
  /** This month per company, largest first; empty with ?entity=. */
  perCompany: z.array(z.object({ entityId: id, name: z.string(), amountNgn: signedTotal })),
})
export type SpentTile = z.infer<typeof spentTile>

export const financeOverview = z.object({
  /** The Lagos day the figures were read for. */
  asOf: isoDate,
  collected: collectedTile.optional(),
  owed: owedTile.optional(),
  /**
   * Finance slice 4 (decision 0073): ledger balances of the bank accounts in scope. Needs
   * `finance.ledger`; absent for members limited to projects and when no company has started.
   */
  cash: cashTile.optional(),
  /** Finance slice 8: what the group owes vendors on approved bills (PR 2 fills it). */
  youOwe: youOweTile.optional(),
  /** Finance slice 9: paid to contractors and suppliers on bills, this month and last. */
  spent: spentTile.optional(),
  /** Finance slice 10: WHT to the NRS and state IRSs, the next due first. */
  taxesDue: taxesDueTile.optional(),
})
export type FinanceOverview = z.infer<typeof financeOverview>
