import { z } from 'zod'
import { id, isoDate, paginated, paginationInput } from '../common/schemas'
import { addDays } from '../projects/days'
import { BOOKS_STATES, VAT_ON_COSTS } from './enums'

// Books settings (Finance slice 3 plan §4, decisions 0057 and 0064): each company's start date,
// VAT on costs and the catch-up's progress. "Company", never "entity", on screen.

export const vatOnCosts = z.enum(VAT_ON_COSTS)
export const booksState = z.enum(BOOKS_STATES)

const at = z.iso.datetime({ offset: true })
const count = z.number().int().min(0)

/** True for the last day of its month: "2026-11-30", "2028-02-29". */
export function isMonthEnd(day: string): boolean {
  return addDays(day, 1).slice(8, 10) === '01'
}

/** The last month-end strictly before `day`: "2026-12-03" → "2026-11-30"; "2026-11-30" → "2026-10-31". */
export function monthEndBefore(day: string): string {
  return addDays(`${day.slice(0, 8)}01`, -1)
}

/** The day after the start: the first day the books in Vento Real Estate take. */
export const firstBooksDay = (startOn: string) => addDays(startOn, 1)

export const START_NOT_PAST_MESSAGE = 'Pick a month-end before today.'
export const START_FROZEN_MESSAGE = 'The start date is fixed once the opening balances are sent.'

/** A month-end; "before today" needs the Lagos today, so the server checks that (start_not_past). */
export const monthEnd = isoDate.refine(isMonthEnd, { message: START_NOT_PAST_MESSAGE })

export const catchUp = z.object({
  total: count,
  done: count,
  /** The last entry date posted so far. */
  through: isoDate.nullable(),
  finished: z.boolean(),
  stopped: z.object({ at, label: z.string(), message: z.string() }).nullable(),
})
export type CatchUp = z.infer<typeof catchUp>

export const booksRow = z.object({
  entityId: id,
  companyName: z.string(),
  state: booksState,
  /** The last day before the books in Vento Real Estate begin. */
  ledgerStartOn: isoDate.nullable(),
  /** The month-end before the first receipt, or before today with none. */
  suggestedStartOn: isoDate,
  /** The first receipt's day and number ("RCT-0001 on 3 Dec 2026", the pre-fill's reason). */
  firstReceiptOn: isoDate.nullable(),
  firstReceiptNumber: z.string().nullable(),
  vatOnCosts,
  /** The accountant confirms the company is small (Finance slice 9, decision 0083). */
  whtSmallCompany: z.boolean(),
  startedAt: at.nullable(),
  lockedThrough: isoDate.nullable(),
  /** Null until the books start. */
  catchUp: catchUp.nullable(),
  version: z.number().int().min(1),
})
export type BooksRow = z.infer<typeof booksRow>

/** The companies' books; `setUpNow` when this read copied the chart template (first open). */
export const booksList = paginated(booksRow).extend({ setUpNow: z.boolean() })
export type BooksList = z.infer<typeof booksList>

export const listBooksInput = paginationInput.extend({
  pageSize: z.coerce.number().int().min(1).max(50).default(25),
})

export const booksEntityInput = z.strictObject({ entityId: id })

export const updateBooksInput = z
  .strictObject({
    entityId: id,
    version: z.number().int().min(1),
    ledgerStartOn: monthEnd.optional(),
    vatOnCosts: vatOnCosts.optional(),
    whtSmallCompany: z.boolean().optional(),
  })
  .refine(
    (v) =>
      v.ledgerStartOn !== undefined ||
      v.vatOnCosts !== undefined ||
      v.whtSmallCompany !== undefined,
    {
      message: 'Change the start date, VAT on costs or the small company setting',
    },
  )
export type UpdateBooksInput = z.input<typeof updateBooksInput>
