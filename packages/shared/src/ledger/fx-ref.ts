import { z } from 'zod'
import { id, isoDate } from '../common/schemas'
import { FX_RATE_SOURCES } from '../sales/catalog'

// A rate as a record names it (Finance slice 7 plan §4), apart from fx.ts so Record receipt's
// schemas can use it without pulling the ledger's read models in (and with them an import cycle).

/** Key, value, source, date and its label ("CBN · Thu 31 Dec 2026"). */
export const rateRef = z.object({
  id,
  rate: z.string(),
  source: z.enum(FX_RATE_SOURCES),
  date: isoDate,
  label: z.string(),
})
export type RateRef = z.infer<typeof rateRef>
