import { z } from 'zod'
import { Decimal, toMoneyString } from '../common/decimal'
import { textDigest } from '../common/digest'
import { id, isoDate, paginationInput } from '../common/schemas'
import { HIDDEN_CHARACTERS_IN_TEXT_MESSAGE, hasHiddenCharactersInText } from '../common/text'
import { fxRate } from '../payments/schedule-schema'
import { addDays } from '../projects/days'
import { FX_RATE_SOURCES, type FxRateSource } from '../sales/catalog'
import { rateRef } from './fx-ref'
import { fxDayText, fxSourceLabel, weekdayDayText } from './fx-words'
import { booksViewState, signedTotal } from './views'

// FX rates and revaluation (Finance slice 7 plan §2, §4; decisions 0077 and 0078). Rates are the
// organization's own list, typed in Release 1. The helpers here are product rules, not statutory
// values: one place, named and tested, shared by the server and the screens. Money and rates are
// decimal strings worked with Decimal, rounded once, half up (away from zero), to the kobo.

/** The foreign currencies a rate can be for. */
export const FX_CURRENCIES = ['USD', 'GBP', 'EUR'] as const
export type FxCurrency = (typeof FX_CURRENCIES)[number]
export const fxCurrency = z.enum(FX_CURRENCIES, { message: 'Choose a currency' })

/** A day with no rate of its own borrows the latest one up to this many days before (0077). */
export const RATE_LOOKBACK_DAYS = 7

/** A new rate further than this percentage from the last live one asks to confirm (a typo guard). */
export const RATE_JUMP_CONFIRM_PERCENT = '10'

/** Which source wins on the same day: CBN official, then the bank's, then a manual rate. */
const SOURCE_RANK: Readonly<Record<FxRateSource, number>> = {
  cbn_official: 0,
  bank: 1,
  manual: 2,
}

/** The days a rate for `on` may be dated: `on` and the 7 before it. */
export const rateWindow = (on: string): { from: string; to: string } => ({
  from: addDays(on, -RATE_LOOKBACK_DAYS),
  to: on,
})

export type RateCandidate = {
  currency: string
  date: string
  source: FxRateSource
  /** Withdrawn rates are never offered. */
  withdrawn?: boolean
}

/** True when `a` is offered before `b`: the later date, then the source order. */
export const rateBefore = (a: RateCandidate, b: RateCandidate): boolean =>
  a.date > b.date || (a.date === b.date && SOURCE_RANK[a.source] < SOURCE_RANK[b.source])

/**
 * The rate Vento Real Estate offers for `currency` on `on` (0077): the latest live rate dated
 * within the window, CBN official first on the same day, then bank, then manual. `sources` narrows
 * the choice (Record receipt's pre-fill asks for CBN only). Null when none is in the window.
 */
export function offeredRate<T extends RateCandidate>(
  rates: readonly T[],
  currency: string,
  on: string,
  sources: readonly FxRateSource[] = FX_RATE_SOURCES,
): T | null {
  const { from } = rateWindow(on)
  let best: T | null = null
  for (const r of rates) {
    if (r.withdrawn || r.currency !== currency || !sources.includes(r.source)) continue
    if (r.date > on || r.date < from) continue
    if (!best || rateBefore(r, best)) best = r
  }
  return best
}

/** Every live rate for `currency` in `on`'s window, in the order they'd be offered. */
export function rateOptions<T extends RateCandidate>(
  rates: readonly T[],
  currency: string,
  on: string,
): T[] {
  const { from } = rateWindow(on)
  return rates
    .filter((r) => !r.withdrawn && r.currency === currency && r.date <= on && r.date >= from)
    .sort((a, b) => (rateBefore(a, b) ? -1 : rateBefore(b, a) ? 1 : 0))
}

/**
 * One revaluation unit at a closing rate (0078): the new naira is the currency balance at the
 * rate, rounded once, half up, to the kobo; the difference is new less carrying. Signed, debit
 * positive.
 */
export function revalueUnit(
  balance: string,
  carrying: string,
  rate: string,
): { newNgn: string; difference: string } {
  const newNgn = toMoneyString(new Decimal(balance).times(rate))
  return { newNgn, difference: toMoneyString(new Decimal(newNgn).minus(carrying)) }
}

/** |rate − cbn| ÷ cbn × 100, one decimal, half up: 2,016.50 against 1,975 → "2.1". */
export function rateDifferencePercent(rate: string, cbn: string): string {
  return new Decimal(rate).minus(cbn).abs().div(cbn).times(100).toFixed(1)
}

/**
 * How far a new rate is from the previous live one, when that is more than 10% (the typo guard):
 * `percent` to two decimals with no trailing zeros ("900", "10.01"). Null at or under 10%.
 */
export function rateJump(
  rate: string,
  previous: string,
): { percent: string; above: boolean } | null {
  const change = new Decimal(rate).minus(previous)
  const percent = change.abs().div(previous).times(100)
  if (percent.lte(RATE_JUMP_CONFIRM_PERCENT)) return null
  return { percent: percent.toDecimalPlaces(2).toString(), above: change.gt(0) }
}

/** (rate − earlier) ÷ earlier × 100, signed, one decimal, half up: "0.8", "-1.2", "0.0". */
export function rateChangePercent(rate: string, earlier: string): string {
  const value = new Decimal(rate).minus(earlier).div(earlier).times(100).toDecimalPlaces(1)
  return value.isZero() ? '0.0' : value.toFixed(1)
}

/**
 * "CBN · 8 Jan 2027" for a rate dated the day asked for, "CBN · Fri 8 Jan 2027" when it was
 * borrowed from an earlier day (the weekday shows which), or with no day asked.
 */
export function rateLabel(r: { source: FxRateSource; date: string }, on?: string): string {
  const day = on === r.date ? fxDayText(r.date) : weekdayDayText(r.date)
  return `${fxSourceLabel(r.source)} · ${day}`
}

// --- Schemas (plan §4) -----------------------------------------------------------------------

export { type RateRef, rateRef } from './fx-ref'

const fxRateSource = z.enum(FX_RATE_SOURCES, { message: 'Choose where the rate is from' })
const count = z.number().int().min(0)
const at = z.iso.datetime({ offset: true })
const version = z.number().int().min(1)
/** As receipts' notes: NUL and other hidden characters get words, never a server error. */
const noHidden = { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE }
const note = z
  .string()
  .trim()
  .min(1, { message: 'Write a note, or leave it out' })
  .max(200, { message: 'Keep the note under 200 characters' })
  .refine((v) => !hasHiddenCharactersInText(v), noHidden)

export const fxRateRow = z.object({
  id,
  currency: fxCurrency,
  date: isoDate,
  rate: z.string(),
  source: fxRateSource,
  note: z.string().nullable(),
  enteredBy: z.string(),
  enteredAt: at,
  version: z.number().int(),
  used: z.boolean(),
  /** The first record that used it ("RCT-0031", "Revaluation 31 Dec 2026 · Parkview Homes Ltd"). */
  usedBy: z.string().nullable(),
  /** How many records used it (the withdraw sheet's "RCT-0031 and 2 others"). */
  usedCount: count,
  withdrawn: z.object({ at, by: z.string(), reason: z.string() }).nullable(),
})
export type FxRateRow = z.infer<typeof fxRateRow>

export const listFxRatesInput = paginationInput.extend({
  currency: fxCurrency.optional(),
  source: fxRateSource.optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  /** Show withdrawn rates too (struck through). */
  withdrawn: z.boolean().default(false),
})
export type ListFxRatesInput = z.input<typeof listFxRatesInput>

export const latestRates = z.object({
  today: isoDate,
  currencies: z.array(
    z.object({
      currency: fxCurrency,
      offered: rateRef.nullable(),
      /** The rate offered a week before today, for the change. */
      weekAgo: z.string().nullable(),
      /** Signed, one decimal ("0.8", "-1.2"); null without both rates. */
      changePercent: z.string().nullable(),
    }),
  ),
})
export type LatestRates = z.infer<typeof latestRates>

export const addFxRateInput = z.strictObject({
  currency: fxCurrency,
  date: isoDate,
  rate: fxRate,
  source: fxRateSource,
  note: note.optional(),
  /** **Add anyway** after the jump warning. */
  confirmJump: z.boolean().default(false),
})
export type AddFxRateInput = z.input<typeof addFxRateInput>

export const correctFxRateInput = z.strictObject({
  id,
  version,
  rate: fxRate,
  /** null clears the note; absent keeps it. */
  note: note.nullish(),
  confirmJump: z.boolean().default(false),
})
export type CorrectFxRateInput = z.input<typeof correctFxRateInput>

export const removeFxRateInput = z.strictObject({ id, version })
export type RemoveFxRateInput = z.input<typeof removeFxRateInput>

export const withdrawFxRateInput = z.strictObject({
  id,
  version,
  reason: z
    .string()
    .trim()
    .min(3, { message: 'Say why in at least 3 characters' })
    .max(300, { message: 'Keep the reason under 300 characters' })
    .refine((v) => !hasHiddenCharactersInText(v), noHidden),
})
export type WithdrawFxRateInput = z.input<typeof withdrawFxRateInput>

// --- Revaluation (plan §4; decision 0078) ------------------------------------------------------

export const REVALUATION_KINDS = ['month_end', 'start'] as const
export type RevaluationKind = (typeof REVALUATION_KINDS)[number]
export const revaluationKind = z.enum(REVALUATION_KINDS)

/** At most this many runs, dates and history rows on a company's page. */
export const MAX_REVALUATION_DATES = 24
/** A run examines at most this many units (a database check too). */
export const MAX_REVALUATION_UNITS = 5000

export const revaluationUnit = z.object({
  /** "account:currency" for a bank account, "account:currency:sale" on refunds payable. */
  key: z.string(),
  accountId: id,
  /** "1150-01 Bank: Access GBP ··4410". */
  accountLabel: z.string(),
  currency: fxCurrency,
  /** "SUB-0098" on refunds payable; null for a bank account. */
  sale: z.string().nullable(),
  balance: signedTotal,
  carryingNgn: signedTotal,
  rate: rateRef.nullable(),
  newNgn: signedTotal.nullable(),
  difference: signedTotal.nullable(),
  /** Currency balance 0 with naira left: cleared by the run. */
  settled: z.boolean(),
})
export type RevaluationUnit = z.infer<typeof revaluationUnit>

/** Why a date can't be revalued now (the footer's reason); `nothing` is done, not refused. */
export const REVALUATION_BLOCKS = [
  'not_started',
  'posting',
  'stopped',
  'locked',
  'before_books',
  'not_reached',
  'start_locked',
  'rate_missing',
  /** A revalued balance past numeric(14,2): almost always a rate typed wrong (PR 2, plan §12). */
  'too_large',
  'account_unusable',
  'nothing',
] as const
export type RevaluationBlock = (typeof REVALUATION_BLOCKS)[number]
export const revaluationBlock = z.enum(REVALUATION_BLOCKS)

export const runSummary = z.object({
  id,
  kind: revaluationKind,
  on: isoDate,
  entryId: id,
  /** "JE-0231". */
  number: z.string(),
  postedAt: at,
  by: z.string(),
  changed: count,
  net: signedTotal,
  /** Each currency's rate the run used, with its currency ("GBP ₦1,975.00 · CBN · …"). */
  rates: z.array(rateRef.extend({ currency: fxCurrency })),
})
export type RunSummary = z.infer<typeof runSummary>

export const revaluationPreview = z.object({
  entityId: id,
  companyName: z.string(),
  on: isoDate,
  kind: revaluationKind,
  /** "31 Dec 2026", "the start, 30 Nov 2026". */
  label: z.string(),
  rates: z.array(
    z.object({
      currency: fxCurrency,
      chosen: rateRef.nullable(),
      options: z.array(rateRef).max(10),
      missing: z.boolean(),
      usedByLastRun: z.boolean(),
    }),
  ),
  units: z.array(revaluationUnit).max(MAX_REVALUATION_UNITS),
  changed: count,
  totals: z.array(z.object({ currency: fxCurrency, net: signedTotal })),
  net: signedTotal,
  /** "7110 FX gains and losses: unrealised", or 3200 for the start. */
  offsetAccount: z.string(),
  blocked: revaluationBlock.nullable(),
  /** `blocked` in words, as the post would refuse it (the footer's reason); null when none. */
  message: z.string().nullable(),
  digest: z.string(),
  runs: z.array(runSummary).max(20),
  /** "Buyer money held", … */
  neverRevalued: z.array(z.string()),
})
export type RevaluationPreview = z.infer<typeof revaluationPreview>

export const revaluationInput = z.strictObject({
  entityId: id,
  on: isoDate,
  /** A picked rate per currency; others take the default. */
  rates: z
    .array(z.strictObject({ currency: fxCurrency, rateId: id }))
    .max(FX_CURRENCIES.length)
    .default([]),
})
export type RevaluationInput = z.input<typeof revaluationInput>

export const postRevaluationInput = revaluationInput.extend({
  /** The preview's `digest`. */
  digest: z.string().min(1).max(200),
})
export type PostRevaluationInput = z.input<typeof postRevaluationInput>

export const postRevaluationResult = z.object({ run: runSummary, notice: z.string() })
export type PostRevaluationResult = z.infer<typeof postRevaluationResult>

export const revaluationCompanyInput = z.strictObject({ entityId: id })

export const revaluationCompany = z.object({
  entityId: id,
  companyName: z.string(),
  state: booksViewState,
  startOn: isoDate.nullable(),
  lockedThrough: isoDate.nullable(),
  dates: z
    .array(
      z.object({
        on: isoDate,
        kind: revaluationKind,
        label: z.string(),
        lastRun: runSummary.nullable(),
      }),
    )
    .max(MAX_REVALUATION_DATES + 1),
  history: z.array(runSummary).max(MAX_REVALUATION_DATES),
  canRun: z.boolean(),
})
export type RevaluationCompany = z.infer<typeof revaluationCompany>

export const revaluationRunInput = z.strictObject({ id })

/** A posted run with its stored inputs, read-only (history and audit). */
export const revaluationRun = runSummary.extend({
  entityId: id,
  companyName: z.string(),
  units: z.array(revaluationUnit).max(MAX_REVALUATION_UNITS),
})
export type RevaluationRun = z.infer<typeof revaluationRun>

/**
 * What a preview showed, as one short string: each currency's chosen rate, then each unit's key
 * and difference, in the preview's order. The post is refused when the server's differs (rule 9).
 */
export function revaluationDigest(preview: {
  rates: readonly { currency: string; chosen: { id: string } | null }[]
  units: readonly { key: string; difference: string | null }[]
}): string {
  const rates = preview.rates.map((r) => `${r.currency}=${r.chosen?.id ?? '-'}`).join(',')
  const units = preview.units.map((u) => `${u.key}=${u.difference ?? '-'}`).join(',')
  return `${preview.units.length}:${textDigest(`${rates}|${units}`)}`
}
