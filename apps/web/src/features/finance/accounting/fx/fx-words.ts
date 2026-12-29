import {
  Decimal,
  type FxCurrency,
  type FxRateRow,
  fxDayText,
  fxSourceLabel,
  rateTargetLabel,
  usedByText,
} from '@vento/shared'
import { formatDate, formatDayMonth } from '@vento/ui/lib/format'

/*
 * FX rates' words on screen (Finance slice 7 plan §7). The server's refusals and the shared
 * helpers (fx-words in @vento/shared) say the rest, so both sides read the same.
 */

export const FX_COPY = {
  title: 'FX rates',
  description: "Offered on receipts and used at month-end. Rates aren't fetched.",
  addRate: 'Add rate',
  empty:
    'No rates yet. Add the CBN rate for each currency you receive, and Vento Real Estate offers it on receipts.',
  filteredEmpty: 'No rates match these filters.',
  onlyWithdrawn: 'No rates in use. The withdrawn ones are kept, with who withdrew them and why.',
  clearFilters: 'Clear filters',
  loadError: "FX rates couldn't load. Check your connection and try again.",
  latestError: "Today's rates couldn't load.",
  currencyLabel: 'Currency',
  showWithdrawn: 'Show withdrawn',
  offeredNote: 'What receipts are offered now',
  correct: 'Correct',
  remove: 'Remove',
  withdraw: 'Withdraw',
  notUsed: 'Not used yet',
  used: 'Used',
  withdrawn: 'Withdrawn',
  offline: "You're offline. Save when you're back online.",
  removedMeanwhile: 'Someone removed this rate.',
} as const

/** One currency order everywhere on FX rates: pounds, dollars, euros (the board's). */
export const FX_ORDER: readonly FxCurrency[] = ['GBP', 'USD', 'EUR']

/** Each currency's rate field hint, near what it trades at. */
export const RATE_PLACEHOLDER: Readonly<Record<FxCurrency, string>> = {
  GBP: 'e.g. 1975.50',
  USD: 'e.g. 1450.25',
  EUR: 'e.g. 1690.00',
}

/**
 * A rate per unit in naira as typed, never through a float: "1975.000000" → "₦1,975.00",
 * "1397.253400" → "₦1,397.2534". Two decimals at least, six at most.
 */
export function rateText(rate: string): string {
  const fixed = new Decimal(rate).toFixed(6).replace(/0{1,4}$/, '')
  const [whole = '0', fraction = '00'] = fixed.split('.')
  return `₦${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${fraction.padEnd(2, '0')}`
}

/** "Today · 28 Dec 2026". */
export const todayHeading = (today: string) => `Today · ${fxDayText(today)}`

/** A row's status line under its badge: who used it, or who withdrew it and why. */
export function statusDetail(r: FxRateRow): string | null {
  if (r.withdrawn) {
    return `${formatDayMonth(r.withdrawn.at)} by ${r.withdrawn.by}: “${r.withdrawn.reason}”`
  }
  if (r.used && r.usedBy) return `by ${usedByText(r.usedBy, r.usedCount)}`
  return null
}

/** "Entered 28 Dec 2026 by Tunde Ola". */
export const enteredText = (r: FxRateRow) => `${r.enteredBy} · ${formatDate(r.enteredAt)}`

/** "CBN GBP rate for 31 Dec 2026", the rate as sheets and toasts name it. */
export const rateName = (r: Pick<FxRateRow, 'source' | 'currency' | 'date'>) =>
  `${fxSourceLabel(r.source)} ${r.currency} rate for ${fxDayText(r.date)}`

/** "Actions for CBN GBP 31 Dec 2026". */
export const rowMenuLabel = (r: Pick<FxRateRow, 'source' | 'currency' | 'date'>) =>
  `Actions for ${rateTargetLabel(r)}`

/** The toasts after a change. */
export const correctedNotice = (r: Pick<FxRateRow, 'source' | 'currency' | 'date'>) =>
  `${rateName(r)} corrected`
export const removedNotice = (r: Pick<FxRateRow, 'source' | 'currency' | 'date'>) =>
  `${rateName(r)} removed`
export const withdrawnNotice = (r: Pick<FxRateRow, 'source' | 'currency' | 'date'>) =>
  `${rateName(r)} withdrawn`

/** "Withdraw the CBN GBP rate for 31 Dec 2026?" */
export const withdrawTitle = (r: Pick<FxRateRow, 'source' | 'currency' | 'date'>) =>
  `Withdraw the ${rateName(r)}?`

/**
 * "RCT-0031 and 2 others used it. They keep ₦1,975.00. Receipts and revaluation stop offering
 * it, and you can add the right rate after."
 */
export function withdrawLead(r: FxRateRow): string {
  const who = r.usedBy
    ? usedByText(r.usedBy, r.usedCount)
    : r.usedCount > 1
      ? `${r.usedCount} records`
      : 'A record'
  return `${who} used it. ${r.usedCount > 1 ? 'They keep' : 'It keeps'} ${rateText(r.rate)}. Receipts and revaluation stop offering it, and you can add the right rate after.`
}

/** "Now ₦1,980.00 by Tunde Ola": what someone else saved while a sheet was open. */
export const nowText = (r: Pick<FxRateRow, 'rate' | 'enteredBy'>) =>
  `Now ${rateText(r.rate)} by ${r.enteredBy}.`

/** "already a rate" for someone who may add but not correct: who can. */
export const existsForAdder = (message: string) =>
  `${message.replace(/ Correct it instead\.$/, '')} Only people with Accounting edit for every company can correct it.`
