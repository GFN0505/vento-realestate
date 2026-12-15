import { z } from 'zod'
import { currency, id, isoDate, paginated, paginationInput } from '../common/schemas'
import { contactSegment } from '../contacts/schema'
import { OVERDUE_BUCKETS } from '../payments/catalog'
import { callOutcome } from './calls-schema'

// Overdue buyers (Sales slice 7 plan §4): the active sales with something overdue, from payments'
// ageing (decision 0042), within the viewer's companies and projects. Amounts are in the plan's
// currency; the naira figure is each sale at its own fixed rate ("≈" when foreign, question 7).

export const OVERDUE_SORTS = ['oldest', 'amount'] as const
export type OverdueSort = (typeof OVERDUE_SORTS)[number]

const moneyText = z.string().regex(/^\d{1,14}\.\d{2}$/)
/** A sum of many sales' naira figures: it may pass numeric(14,2). */
const totalText = z.string().regex(/^\d{1,18}\.\d{2}$/)
const count = z.number().int().min(0)

export const listOverdueInput = paginationInput.extend({
  /** The location switcher: intersected with the viewer's companies (outside them: empty). */
  entityId: id.optional(),
  projectId: id.optional(),
  bucket: z.enum(OVERDUE_BUCKETS).optional(),
  segment: contactSegment.optional(),
  /** A buyer's name or phone, a unit number, or "SUB-0098". */
  q: z.string().trim().max(60, { message: 'Use 60 characters or fewer' }).optional(),
  /** Oldest due date first (then the bigger amount), or the bigger amount first. */
  sort: z.enum(OVERDUE_SORTS).default('oldest'),
})
export type ListOverdueInput = z.input<typeof listOverdueInput>

/** Overdue totals: the list's header and Home's *Overdue* tile. */
export const overdueTotals = z.object({
  /** Σ each sale's naira figure (foreign sales at their own fixed rate). */
  amountNgnApprox: totalText,
  /** A foreign sale is in it: show "≈". */
  approximate: z.boolean(),
  buyers: count,
  sales: count,
  /** Per currency, NGN first, then A–Z. */
  byCurrency: z.array(z.object({ currency, amount: totalText, sales: count })),
})
export type OverdueTotals = z.infer<typeof overdueTotals>

/** The newest contact with the buyer about this sale: a call, or a reminder that was sent. */
export const lastContact = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('call'), at: z.iso.datetime(), outcome: callOutcome }),
  z.object({ kind: z.literal('reminder'), at: z.iso.datetime() }),
])

export const overdueRow = z.object({
  subscriptionId: id,
  /** "SUB-0098". */
  number: z.string(),
  buyer: z.object({
    id,
    name: z.string(),
    /** For **Call** (`tel:`) on phones. */
    phone: z.string().nullable(),
    segment: contactSegment.nullable(),
    /** The buyer's local time abroad. */
    timeZone: z.string().nullable(),
  }),
  unit: z.object({ id, number: z.string() }),
  project: z.object({ id, name: z.string() }),
  entityId: id,
  currency,
  /** Σ amount − paid over the overdue rows, in the plan's currency. */
  amount: moneyText,
  amountNgnApprox: moneyText,
  /** How many instalments are overdue. */
  rows: z.number().int().min(1),
  oldestDueOn: isoDate,
  days: z.number().int().min(1),
  bucket: z.enum(OVERDUE_BUCKETS),
  /** The sale's promise to pay, while it is today or later. */
  promiseOn: isoDate.nullable(),
  lastContact: lastContact.nullable(),
  /** Whether a reminder can be emailed (never the address itself). */
  hasEmail: z.boolean(),
})
export type OverdueRow = z.infer<typeof overdueRow>

export const overdueList = paginated(overdueRow).extend({ totals: overdueTotals })
export type OverdueList = z.infer<typeof overdueList>

/** Home's *Overdue buyers* panel: the oldest first (up to 5). */
export const overduePanelRow = z.object({
  subscriptionId: id,
  number: z.string(),
  buyerName: z.string(),
  unitNumber: z.string(),
  projectName: z.string(),
  currency,
  amount: moneyText,
  amountNgnApprox: moneyText,
  oldestDueOn: isoDate,
  days: z.number().int().min(1),
  bucket: z.enum(OVERDUE_BUCKETS),
})

/** Home's queue item "Tunde Bakare promised to pay today" (still overdue). */
export const promiseDueRow = z.object({
  subscriptionId: id,
  number: z.string(),
  buyerName: z.string(),
  unitNumber: z.string(),
  /** What is overdue, in the plan's currency. */
  amount: moneyText,
  currency,
})
