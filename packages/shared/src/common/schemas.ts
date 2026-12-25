import { z } from 'zod'

/** UUID v7 primary keys. */
export const id = z.uuid({ version: 'v7', message: 'Invalid ID' })

/** ISO 4217 currencies the product handles. NGN is the base currency. */
export const currency = z.enum(['NGN', 'USD', 'GBP', 'EUR'])
export type Currency = z.infer<typeof currency>

/**
 * The earliest calendar date any input takes. `z.iso.date` accepts year 0000, which Postgres has
 * no date for (an insert or a filter on it would be a server error), and nothing the product
 * records is older than the oldest land titles it holds.
 */
export const EARLIEST_DATE = '1900-01-01'
export const EARLIEST_DATE_MESSAGE = 'Enter a date from 1900 onwards'

/** A calendar date with no time (due dates, permit dates): "2026-11-25", from 1900 on. */
export const isoDate = z.iso
  .date({ message: 'Enter a valid date' })
  // `abort`: a schema's own date floor (encumbrances) mustn't repeat these words.
  .refine((v) => v >= EARLIEST_DATE, { message: EARLIEST_DATE_MESSAGE, abort: true })

// numeric(14,3): up to 11 digits before the point and 3 after.
const QUANTITY_PATTERN = /^\d{1,11}(\.\d{1,3})?$/

/**
 * A BoQ quantity as a decimal string, never a number: "18400" → "18400.000". Zero or more here;
 * the BoQ's own schema asks for more than 0. Normalised without decimal.js (string work only),
 * so light screens can use it.
 */
export const quantity = z
  .string()
  .trim()
  .regex(QUANTITY_PATTERN, { message: 'Enter a quantity like 18400 or 12.5' })
  .transform((v) => {
    const [whole = '0', fraction = ''] = v.split('.')
    return `${whole.replace(/^0+(?=\d)/, '')}.${fraction.padEnd(3, '0')}`
  })

/** Deepest page a list serves: past it, narrow the search (an OFFSET that deep is a full scan). */
export const MAX_PAGE = 10_000

/** Input for every list endpoint. */
export const paginationInput = z.object({
  page: z.coerce.number().int().min(1).max(MAX_PAGE).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
})
export type PaginationInput = z.infer<typeof paginationInput>

/** Output shape for every list endpoint: `{ items, page, pageSize, total }`. */
export function paginated<T extends z.ZodType>(item: T) {
  return z.object({
    items: z.array(item),
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    total: z.number().int().min(0),
  })
}
