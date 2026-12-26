import { z } from 'zod'
import { id, isoDate } from '../common/schemas'
import { signedTotal } from './views'

// Between companies (Finance slice 5 plan §4, §5; decision 0074): for each pair of companies, A's
// net on intercompany accounts (due from and due to related companies) naming B, against B's
// naming A, as at a day, from each company's own books. Not consolidated. A pair shows only when
// the viewer can see both companies (owner Q6).

const count = z.number().int().min(0)
const named = z.object({ id, name: z.string() })

/** `entityId`: only the pairs touching that company. */
export const betweenInput = z.strictObject({ asAt: isoDate, entityId: id.optional() })
export type BetweenInput = z.input<typeof betweenInput>

export const betweenPair = z.object({
  a: named,
  b: named,
  /** A's net naming B, debit positive: above zero, B owes A. */
  aNet: signedTotal,
  /** B's net naming A, debit positive. */
  bNet: signedTotal,
  /** `aNet + bNet`: zero when the two books agree. */
  difference: signedTotal,
  agrees: z.boolean(),
})
export type BetweenPair = z.infer<typeof betweenPair>

export const between = z.object({
  asAt: isoDate,
  pairs: z.array(betweenPair),
  /** Intercompany lines naming no company (posted before the requirement, 0100). */
  untagged: z.array(
    z.object({
      entityId: id,
      name: z.string(),
      accountName: z.string(),
      amount: signedTotal,
      /** Where it came from, for the words (`untaggedText`). */
      source: z.enum(['opening_balance', 'posted']),
    }),
  ),
  /** Pairs with one side outside the viewer's companies: counted, never shown. */
  hiddenPairs: count,
  notStarted: z.array(z.object({ entityId: id, name: z.string() })),
})
export type Between = z.infer<typeof between>
