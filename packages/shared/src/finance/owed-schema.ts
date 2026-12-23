import { z } from 'zod'
import { currency, id, isoDate, paginated, paginationInput } from '../common/schemas'
import { OVERDUE_BUCKETS } from '../payments/catalog'
import { overdueTotals } from '../sales/overdue-schema'

// Buyers who owe (Finance slice 1): active sales with something overdue or due in the next 7
// days, from payments' ageing and its due-this-week twin (decision 0042), within the viewer's
// companies and projects. Finance's money view: no calls, promises or segments (Sales' chase
// tools stay on Sales' Overdue buyers). Amounts in the plan's currency; naira at the sale's own
// fixed rate ("≈" when foreign).

export const OWED_SHOWS = ['all', 'overdue', 'due_soon'] as const
export type OwedShow = (typeof OWED_SHOWS)[number]
export const OWED_SORTS = ['oldest', 'amount'] as const
export type OwedSort = (typeof OWED_SORTS)[number]

const moneyText = z.string().regex(/^\d{1,14}\.\d{2}$/)
const count = z.number().int().min(0)

export const listOwedInput = paginationInput.extend({
  /** The location switcher: intersected with the viewer's companies (outside them: empty). */
  entityId: id.optional(),
  projectId: id.optional(),
  /** The chip: overdue and due this week (default), overdue only, or due this week only. */
  show: z.enum(OWED_SHOWS).default('all'),
  /** A buyer's name, a unit number, or "SUB-0098". */
  q: z.string().trim().max(60, { message: 'Use 60 characters or fewer' }).optional(),
  /** Oldest date first (then the bigger amount), or the bigger amount first. */
  sort: z.enum(OWED_SORTS).default('oldest'),
})
export type ListOwedInput = z.input<typeof listOwedInput>

export const owedRow = z.object({
  subscriptionId: id,
  /** "SUB-0098". */
  number: z.string(),
  buyer: z.object({
    id,
    name: z.string(),
    /** Whether a reminder can be emailed (never the address itself). */
    hasEmail: z.boolean(),
  }),
  unit: z.object({ id, number: z.string() }),
  project: z.object({ id, name: z.string() }),
  entity: z.object({ id, name: z.string() }),
  currency,
  /** Overdue + due this week, in the plan's currency. */
  owed: moneyText,
  owedNgnApprox: moneyText,
  overdue: z
    .object({
      amount: moneyText,
      amountNgnApprox: moneyText,
      rows: z.number().int().min(1),
      oldestDueOn: isoDate,
      days: z.number().int().min(1),
      bucket: z.enum(OVERDUE_BUCKETS),
    })
    .nullable(),
  dueSoon: z
    .object({
      amount: moneyText,
      amountNgnApprox: moneyText,
      rows: z.number().int().min(1),
      firstDueOn: isoDate,
    })
    .nullable(),
  /** The earliest unpaid live row due today or later, however far off; null when none. */
  nextDueOn: isoDate.nullable(),
})
export type OwedRow = z.infer<typeof owedRow>

export const owedList = paginated(owedRow).extend({
  /** Over the rows the filters and chip select (the page's header). */
  totals: z.object({ overdue: overdueTotals, dueSoon: overdueTotals }),
  /** The chips' counts: the filters without the chip. */
  counts: z.object({ all: count, overdue: count, dueSoon: count }),
})
export type OwedList = z.infer<typeof owedList>
