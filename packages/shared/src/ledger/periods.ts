import { addDays } from '../projects/days'

// The periods the ledger's reports read (Finance slice 4 plan §4, decision 0070): the financial
// year is the organization's `financial_year_start_month`, one for the whole group. Pure string
// work on ISO days ("2026-12-25"), so screens can use it without decimal.js.

const pad = (n: number) => String(n).padStart(2, '0')

function parts(day: string): [number, number] {
  const [y = 0, m = 0] = day.split('-').map(Number)
  return [y, m]
}

/** The first day of `day`'s month: "2026-12-25" → "2026-12-01". */
export const monthStartOf = (day: string): string => `${day.slice(0, 8)}01`

/** The last day of `day`'s month: "2028-02-10" → "2028-02-29". */
export function monthEndOf(day: string): string {
  const [y, m] = parts(day)
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${pad(m + 1)}-01`
  return addDays(next, -1)
}

/**
 * The first day of the financial year holding `asAt`, for a year starting in month
 * `fyStartMonth` (1–12): ("2026-12-25", 1) → "2026-01-01"; ("2026-03-31", 4) → "2025-04-01".
 */
export function yearStartOf(asAt: string, fyStartMonth: number): string {
  if (!Number.isInteger(fyStartMonth) || fyStartMonth < 1 || fyStartMonth > 12) {
    throw new Error('ledger: the financial year starts in month 1 to 12')
  }
  const [y, m] = parts(asAt)
  return `${m >= fyStartMonth ? y : y - 1}-${pad(fyStartMonth)}-01`
}

export type TrialBalancePeriod = 'year' | 'month'

/**
 * Where a trial balance's movement starts (plan §4): the period's first day; or, when the books'
 * start S falls on or after it and `asAt` is after S, the day after S, so the opening balances
 * entry (dated S) sits in *Opening*. As at S or earlier the period's start stays, and the opening
 * entry is movement.
 */
export function trialBalanceFrom(
  asAt: string,
  period: TrialBalancePeriod,
  fyStartMonth: number,
  ledgerStartOn: string | null,
): string {
  const start = period === 'year' ? yearStartOf(asAt, fyStartMonth) : monthStartOf(asAt)
  if (ledgerStartOn && ledgerStartOn >= start && asAt > ledgerStartOn) {
    return addDays(ledgerStartOn, 1)
  }
  return start
}

export type LedgerPresetKey = 'this_month' | 'last_month' | 'year_to_date' | 'since_start'
export type LedgerPreset = { key: LedgerPresetKey; label: string; from: string; to: string }

/**
 * The account ledger's period presets (plan §7): This month · Last month · Year to date · Since
 * the books started (from S, so the opening entry is the first line). The first three start on
 * the day after S when S falls inside them, as the trial balance does. No start, no last preset.
 */
export function ledgerPresets(
  today: string,
  ledgerStartOn: string | null,
  fyStartMonth: number,
): LedgerPreset[] {
  const clamp = (from: string, to: string) =>
    ledgerStartOn && ledgerStartOn >= from && to > ledgerStartOn ? addDays(ledgerStartOn, 1) : from
  const lastEnd = addDays(monthStartOf(today), -1)
  const lastStart = monthStartOf(lastEnd)
  const presets: LedgerPreset[] = [
    {
      key: 'this_month',
      label: 'This month',
      from: clamp(monthStartOf(today), today),
      to: today,
    },
    { key: 'last_month', label: 'Last month', from: clamp(lastStart, lastEnd), to: lastEnd },
    {
      key: 'year_to_date',
      label: 'Year to date',
      from: clamp(yearStartOf(today, fyStartMonth), today),
      to: today,
    },
  ]
  if (ledgerStartOn && ledgerStartOn <= today) {
    presets.push({
      key: 'since_start',
      label: 'Since the books started',
      from: ledgerStartOn,
      to: today,
    })
  }
  return presets
}
