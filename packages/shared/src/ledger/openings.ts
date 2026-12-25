import { z } from 'zod'
import { money } from '../common/money'
import { currency, id, isoDate, paginated, paginationInput } from '../common/schemas'
import { fxRate } from '../payments/schedule-schema'
import { fxRateSource } from '../sales/subscriptions-schema'
import { OPENING_STATUSES, WORKED_OUT_KINDS } from './enums'
import { trialBalanceRow } from './trial-balance-import'

// Opening balances (Finance slice 3 plan §4, decisions 0057 and 0068). Typed or imported lines
// are stored on the round; the four worked-out lines never are: they are worked out on read and
// written straight into the opening entry on approval. Amounts are 2-dp text.

export const openingStatus = z.enum(OPENING_STATUSES)
export const workedOutKind = z.enum(WORKED_OUT_KINDS)
export const openingSide = z.enum(['debit', 'credit'])

const at = z.iso.datetime({ offset: true })
const version = z.number().int().min(1)
const memo = z.string().trim().max(200, { message: 'Keep the memo under 200 characters' })

export const openingFx = z.strictObject({ rate: fxRate, source: fxRateSource, date: isoDate })

export const openingLineInput = z.strictObject({
  id: id.optional(),
  accountId: id,
  side: openingSide,
  /** NGN, or the bank account's own currency (then `fx` gives the naira). */
  amount: money.refine((v) => v !== '0.00', { message: 'Enter an amount above 0' }),
  fx: openingFx.optional(),
  projectId: id.optional(),
  counterpartyEntityId: id.optional(),
  memo: memo.optional(),
})
export type OpeningLineInput = z.input<typeof openingLineInput>

export const openingLine = z.object({
  id,
  position: z.number().int().min(1),
  accountId: id,
  code: z.string(),
  accountName: z.string(),
  side: openingSide,
  currency,
  /** In `currency`. */
  amount: money,
  fx: openingFx.nullable(),
  /** The naira the line posts. */
  ngn: money,
  projectId: id.nullable(),
  counterpartyEntityId: id.nullable(),
  memo: z.string().nullable(),
  /** The trial balance row it came from, for imported lines. */
  fileRow: z.number().int().nullable(),
})
export type OpeningLine = z.infer<typeof openingLine>

export const workedOut = z.object({
  kind: workedOutKind,
  code: z.string(),
  accountName: z.string(),
  /** Sales (2200, 2210), refunds (2220) or deliveries (2120) it was worked out from. */
  count: z.number().int().min(0),
  ngn: money,
  /** What foreign sales hold, per currency. */
  foreign: z.array(z.object({ currency, amount: money })),
})
export type WorkedOut = z.infer<typeof workedOut>

export const openingTotals = z.object({ debits: money, credits: money, difference: money })

/**
 * A sales register import whose paid to date is dated after the start (plan §10 "PR 3
 * obligations", 0068): it counts in buyer money held all the same, so send warns about it.
 */
export const lateOpening = z.object({
  jobId: id,
  /** The import's file name, as the Imports page shows it. */
  fileName: z.string(),
  projectName: z.string(),
  /** The latest paid-as-at day among its openings. */
  asAt: isoDate,
  sales: z.number().int().min(1),
})
export type LateOpening = z.infer<typeof lateOpening>

/** A foreign typed line whose rate isn't dated the start (see rateNotAtStartWarning). */
export const rateNotAtStart = z.object({ lineId: id, code: z.string(), rateDate: isoDate })
export type RateNotAtStart = z.infer<typeof rateNotAtStart>

export const openingRound = z.object({
  id,
  entityId: id,
  round: z.number().int().min(1),
  status: openingStatus,
  version,
  /** The start date: the round's own once sent, the books' while a draft. */
  startOn: isoDate.nullable(),
  typed: z.array(openingLine),
  /** Round 1 only. */
  workedOut: z.array(workedOut),
  totals: openingTotals,
  balanced: z.boolean(),
  sent: z.object({ at, by: z.string(), requestId: id.nullable() }).nullable(),
  /** The last request that ended without posting, with its note. */
  /** `cancelled`: the sender (or their leaving) took it back; nobody turned it down. */
  cameBack: z
    .object({ requestId: id, note: z.string(), cancelled: z.boolean().default(false) })
    .nullable(),
  /** `approvedBy`: the last approver, or the only owner who posted it without one. */
  posted: z.object({ entryId: id, number: z.string(), at, approvedBy: z.string() }).nullable(),
  canAdjust: z.boolean(),
  /** Round 1 while a draft: imports with paid to date after the start (see lateOpeningsWarning). */
  lateOpenings: z.array(lateOpening),
  /** Foreign typed lines whose rate is dated before the start (after it, they're refused). */
  ratesNotAtStart: z.array(rateNotAtStart),
})
export type OpeningRound = z.infer<typeof openingRound>

export const openingsEntityInput = z.strictObject({ entityId: id })

export const workedOutLinesInput = paginationInput.extend({
  pageSize: z.coerce.number().int().min(1).max(50).default(25),
  entityId: id,
  kind: workedOutKind,
})
export const workedOutLineRow = z.object({
  /** "SUB-0142 · Adaeze Okonkwo", "BUA Distributors Ltd". */
  label: z.string(),
  projectName: z.string().nullable(),
  /**
   * Credit as held; debit for an offset (a register import undone after the start, labelled as
   * removed), so the lines of a sale taken out net to nothing.
   */
  side: openingSide,
  currency,
  amount: money,
  ngn: money,
})
export const workedOutLines = paginated(workedOutLineRow)

export const setOpeningLineInput = z.strictObject({ entityId: id, version, line: openingLineInput })
export const removeOpeningLineInput = z.strictObject({ entityId: id, version, lineId: id })

/** At most 2,000 rows: a trial balance is far smaller, and the body stays under 1 MiB. */
export const MAX_TRIAL_BALANCE_ROWS = 2000

export const importOpeningLinesInput = z.strictObject({
  entityId: id,
  version,
  rows: z
    .array(trialBalanceRow)
    .min(1, { message: 'The file has no rows' })
    .max(MAX_TRIAL_BALANCE_ROWS, {
      message: `Import up to ${MAX_TRIAL_BALANCE_ROWS.toLocaleString('en-NG')} rows at a time`,
    }),
  /** Check only: every row read and checked as an import, nothing saved (the confirm comes after). */
  check: z.boolean().optional(),
})

export const trialBalanceProblem = z.object({
  row: z.number().int(),
  field: z.string(),
  message: z.string(),
})
export const importOpeningLinesResult = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    round: openingRound,
    /** Lines the file adds (would add, when only checking). */
    added: z.number().int().min(0),
    /** Rows on the worked-out accounts, left out with the old books' figure beside Vento's. */
    skipped: z.array(z.object({ code: z.string(), ngn: money, why: z.string() })),
  }),
  z.object({ ok: z.literal(false), problems: z.array(trialBalanceProblem) }),
])

export const balanceOpeningsInput = z.strictObject({ entityId: id, version })
export const sendOpeningsInput = z.strictObject({
  entityId: id,
  version,
  note: z.string().trim().max(500, { message: 'Keep the note under 500 characters' }).optional(),
})
export const sendOpeningsResult = z.object({ round: openingRound, notice: z.string() })
