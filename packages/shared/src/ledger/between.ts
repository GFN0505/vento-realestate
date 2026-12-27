import { z } from 'zod'
import { id, isoDate } from '../common/schemas'
import { signedTotal } from './views'

// Between companies (Finance slice 5 plan §4, §5; decision 0074): for each pair of companies, A's
// net on intercompany accounts (due from and due to related companies) naming B, against B's
// naming A, as at a day, from each company's own books. Not consolidated. A pair shows only when
// the viewer can see both companies (owner Q6).

const count = z.number().int().min(0)

/** `entityId`: only the pairs touching that company. */
export const betweenInput = z.strictObject({ asAt: isoDate, entityId: id.optional() })
export type BetweenInput = z.input<typeof betweenInput>

/**
 * One side of a pair: the company, whether its books have started, its net naming the other
 * company, and the intercompany accounts to open its ledger on (by id: names are the
 * organization's to change). Each is the account of that subtype its lines naming the other
 * company used (the lowest code if several), else the chart's (1710, 2510 by default); null when
 * the chart has none.
 */
export const betweenSide = z.object({
  id,
  name: z.string(),
  started: z.boolean(),
  /** Debit positive: above zero, the other company owes this one. Zero when not started. */
  net: signedTotal,
  accounts: z.object({ receivableId: id.nullable(), payableId: id.nullable() }),
})
export type BetweenSide = z.infer<typeof betweenSide>

/** `cant_compare`: a side's books haven't started, so its books say nothing yet. */
export const BETWEEN_STATES = ['agrees', 'differs', 'cant_compare'] as const
export type BetweenState = (typeof BETWEEN_STATES)[number]

export const betweenPair = z.object({
  a: betweenSide,
  b: betweenSide,
  state: z.enum(BETWEEN_STATES),
  /** `a.net + b.net`: zero when the two books agree; null when they can't be compared. */
  difference: signedTotal.nullable(),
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
