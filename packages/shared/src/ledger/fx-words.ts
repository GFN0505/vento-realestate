import { Decimal } from '../common/decimal'
import type { Currency } from '../common/schemas'
import { dueDateText, moneyText } from '../payments/words'
import { FX_RATE_SOURCE_LABELS, type FxRateSource } from '../sales/catalog'
import { monthLabel, monthName } from './month-lock'

// FX rates and revaluation in words (Finance slice 7 plan §4, §7; spec UI copy "FX rates";
// decisions 0077 and 0078). The server's refusals and notices and the screens share them, so
// both say the same thing. Calendar parts and signs only: amounts are worked out elsewhere.

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const

/** "2026-12-31" → "31 Dec 2026". */
export const fxDayText = (day: string): string => dueDateText(day)

/** "2026-12-31" → "Thu 31 Dec 2026". */
export function weekdayDayText(day: string): string {
  const weekday = WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()]
  return weekday ? `${weekday} ${dueDateText(day)}` : dueDateText(day)
}

/** "CBN", "Bank", "Manual". */
export const fxSourceLabel = (source: FxRateSource): string => FX_RATE_SOURCE_LABELS[source]

/** The rate's own record in the audit trail and refusals: "CBN GBP 31 Dec 2026". */
export const rateTargetLabel = (r: { source: FxRateSource; currency: string; date: string }) =>
  `${fxSourceLabel(r.source)} ${r.currency} ${fxDayText(r.date)}`

/** A rate per unit in naira: "₦1,975.00". */
export const nairaRateText = (rate: string): string => moneyText(rate, 'NGN')

// --- Rates (plan §4 errors, §7 sheets) ---------------------------------------------------------

export const FX_RATES_VIEW_ACTION = 'see FX rates'
export const FX_RATES_CREATE_ACTION = 'add FX rates and revalue'
export const FX_RATES_EDIT_ACTION = 'change FX rates'

/** Under *Source* on the Add rate sheet (plan Q1; the accountant confirms the figure). */
export const CBN_SOURCE_HELP =
  'CBN: for US dollars the NFEM rate the CBN publishes for the day; for pounds and euros its central rate.'

export const RATE_IN_FUTURE_MESSAGE = "Rates can't be dated after today."

export const RATE_STALE_MESSAGE = 'Someone changed this rate. Check it and try again.'

export const RATE_NOT_USED_MESSAGE = 'Nobody has used this rate yet. Correct or remove it instead.'

/** "There's already a CBN GBP rate for 31 Dec 2026: ₦1,975.00. Correct it instead." */
export const rateExistsMessage = (r: {
  source: FxRateSource
  currency: string
  date: string
  rate: string
}): string =>
  `There's already a ${fxSourceLabel(r.source)} ${r.currency} rate for ${fxDayText(r.date)}: ${nairaRateText(r.rate)}. Correct it instead.`

/** "₦19,750.00 is 900% above the last GBP rate, ₦1,975.00 on 31 Dec 2026. Add it anyway?" */
export const rateJumpMessage = (o: {
  rate: string
  currency: string
  percent: string
  above: boolean
  previous: { rate: string; date: string }
  /** The rate compared with is for a later day (a rate added for a past day). */
  later?: boolean
}): string =>
  `${nairaRateText(o.rate)} is ${o.percent}% ${o.above ? 'above' : 'below'} the ${o.later ? 'next' : 'last'} ${o.currency} rate, ${nairaRateText(o.previous.rate)} on ${fxDayText(o.previous.date)}. Add it anyway?`

/** "RCT-0031 used this rate, so it can't be changed. Withdraw it and add the right one." */
export const rateUsedMessage = (usedBy: string): string =>
  `${usedBy} used this rate, so it can't be changed. Withdraw it and add the right one.`

/** "This rate was withdrawn on 2 Jan 2027. Add the right rate instead." */
export const rateWithdrawnMessage = (withdrawnOn: string): string =>
  `This rate was withdrawn on ${fxDayText(withdrawnOn)}. Add the right rate instead.`

/** Correcting, removing or withdrawing needs every company (owner Q7). */
export const FX_ALL_COMPANIES_MESSAGE =
  'Only people with Accounting for every company can change a rate. Ask your organization owner.'

export const fxAllCompaniesMessage = (ownerName: string | null): string =>
  ownerName
    ? `Only people with Accounting for every company can change a rate. Ask ${ownerName} (owner).`
    : FX_ALL_COMPANIES_MESSAGE

/** "RCT-0031", "RCT-0031 and 1 other", "RCT-0031 and 2 others". */
export function usedByText(first: string, count: number): string {
  const others = count - 1
  if (others <= 0) return first
  return `${first} and ${others} ${others === 1 ? 'other' : 'others'}`
}

/** The add toast: "GBP rate for 31 Dec 2026 added". */
export const rateAddedNotice = (currency: string, date: string): string =>
  `${currency} rate for ${fxDayText(date)} added`

/** The latest strip's change: "+0.8% on a week ago", "−1.2% on a week ago", "No change on a week ago". */
export function weekChangeText(changePercent: string): string {
  if (/^-?0(\.0+)?$/.test(changePercent)) return 'No change on a week ago'
  const negative = changePercent.startsWith('-')
  return `${negative ? '−' : '+'}${changePercent.replace(/^-/, '')}% on a week ago`
}

/** "USD · No rate in the last 7 days". */
export const noRecentRateText = (currency: string, days: number): string =>
  `${currency} · No rate in the last ${days} days`

/** Record receipt, once the rate differs from the CBN rate offered: "differs from CBN by 2.1%". */
export const differsFromCbnText = (percent: string): string =>
  // A rate a hair off reads "under 0.1%", never "0.0%" beside an Edited badge.
  `differs from CBN by ${percent === '0.0' ? 'under 0.1' : percent}%`

export const RATE_EDITED_BADGE = 'Edited'

// --- Revaluation (plan §4 errors, §5 notices, §7 page) ----------------------------------------

/** "31 Dec 2026" for a month-end; "the start, 30 Nov 2026" for the start. */
export const revaluationDateLabel = (kind: 'month_end' | 'start', on: string): string =>
  kind === 'start' ? `the start, ${fxDayText(on)}` : fxDayText(on)

/** The entry's description: "Revaluation at 31 Dec 2026", "Revaluation at the start, 30 Nov 2026". */
export const revaluationDescription = (kind: 'month_end' | 'start', on: string): string =>
  `Revaluation at ${revaluationDateLabel(kind, on)}`

/** A currency's offset line memo: "GBP at ₦1,975.00 · 31 Dec 2026". */
export const revaluationOffsetMemo = (currency: string, rate: string, date: string): string =>
  `${currency} at ${nairaRateText(rate)} · ${fxDayText(date)}`

/** "31 Jan 2027 hasn't come yet. Revalue on or after that day." */
export const notReachedMessage = (on: string): string =>
  `${fxDayText(on)} hasn't come yet. Revalue on or after that day.`

/** "December 2026 is locked for Victoria Gardens Dev. Ltd. Ask for December to be reopened to revalue it." */
export const revaluationLockedMessage = (company: string, on: string): string =>
  `${monthLabel(on)} is locked for ${company}. Ask for ${monthName(on)} to be reopened to revalue it.`

/**
 * "Victoria Gardens Dev. Ltd's books are locked through 31 Dec 2026, so the start can't be
 * revalued. Ask for December to be reopened." The month named is the first after the start.
 */
export const startLockedMessage = (company: string, lockedThrough: string, firstMonth: string) =>
  `${company}'s books are locked through ${fxDayText(lockedThrough)}, so the start can't be revalued. Ask for ${monthName(firstMonth)} to be reopened.`

/** "Add the GBP closing rate for 31 Dec 2026 first." */
export const rateMissingMessage = (currency: string, on: string): string =>
  `Add the ${currency} closing rate for ${fxDayText(on)} first.`

/** "No GBP rate for 31 Dec 2026 or the 7 days before." */
export const noRateInWindowText = (currency: string, on: string, days: number): string =>
  `No ${currency} rate for ${fxDayText(on)} or the ${days} days before.`

/** "Bank: Access GBP ··4410 is archived but still holds £120.00. Restore it to revalue it." */
export const accountUnusableMessage = (
  account: string,
  balance: string,
  currency: Currency,
  state: 'archived' | 'off',
): string =>
  state === 'archived'
    ? `${account} is archived but still holds ${moneyText(balance, currency)}. Restore it to revalue it.`
    : `${account} is switched off but still holds ${moneyText(balance, currency)}. Switch it on to revalue it.`

export const REVALUATION_CHANGED_MESSAGE =
  'The balances changed since you looked. Check the figures and post again.'

/** "Nothing to revalue. Every foreign balance is already at the 31 Dec 2026 rate." */
export const nothingToRevalueMessage = (on: string): string =>
  `Nothing to revalue. Every foreign balance is already at the ${fxDayText(on)} rate.`

/**
 * The post's toast: "Revaluation at 31 Dec 2026 posted · JE-0231 · ₦189,000.00 gain", "… ·
 * ₦52,400.00 loss", "… · net ₦0.00". `net` is the run's net difference on the revalued balances
 * (positive: a gain on assets or a smaller liability).
 */
export function revaluationPostedNotice(
  kind: 'month_end' | 'start',
  on: string,
  entry: string,
  net: string,
): string {
  const head = `${revaluationDescription(kind, on)} posted · ${entry}`
  if (/^-?0(\.0+)?$/.test(net)) return `${head} · net ₦0.00`
  const loss = net.startsWith('-')
  return `${head} · ${moneyText(net.replace(/^-/, ''), 'NGN')} ${loss ? 'loss' : 'gain'}`
}

/** What is never revalued (spec; IAS 21.23, IFRIC 22), in the page's note. */
export const NEVER_REVALUED = [
  'Buyer money held',
  'Buyer charges held',
  'Prepayments',
  'Advances',
  'Land and buildings',
] as const

export const NEVER_REVALUED_NOTE =
  'Never revalued: buyer money held and buyer charges held (money received in advance stays at the rate on the day it came in), prepayments, advances, land and buildings.'

export const BUYER_MONEY_NOT_REVALUED =
  "Buyer money held is never revalued. It's money received in advance, kept at the rate on the day it came in."

// --- Revaluation refusals, units and the close check (Finance slice 7 PR 2) ----------------------

/** "Add the GBP closing rate …", or "Add the GBP and USD closing rates for 31 Dec 2026 first." */
export function ratesMissingMessage(currencies: readonly string[], on: string): string {
  if (currencies.length <= 1) return rateMissingMessage(currencies[0] ?? '', on)
  const names = `${currencies.slice(0, -1).join(', ')} and ${currencies.at(-1)}`
  return `Add the ${names} closing rates for ${fxDayText(on)} first.`
}

/** The books haven't started (or the opening balances wait for approval). */
export const revaluationNotStartedMessage = (company: string): string =>
  `The books for ${company} haven't started yet, so there's nothing to revalue.`

/** Slice 6's catch-up words, for a run: "… Revalue once it's done." */
export const revaluationCatchingUpMessage = (company: string, firstDay: string): string =>
  `Vento Real Estate is still posting records since ${fxDayText(firstDay)} for ${company}. Revalue once it's done.`

export const revaluationCatchUpStoppedMessage = (company: string, firstDay: string): string =>
  `Posting records since ${fxDayText(firstDay)} stopped for ${company}. Fix it in Books settings, then revalue.`

/** A month-end on or before the books' start: "… so 31 Dec 2026 is the first month-end to revalue." */
export const revaluationBeforeBooksMessage = (
  company: string,
  startOn: string,
  firstMonthEnd: string,
): string =>
  `${company}'s books start on ${fxDayText(startOn)}, so ${fxDayText(firstMonthEnd)} is the first month-end to revalue.`

/** "Revalue a month-end, or the books' start (30 Nov 2026)." */
export const notRevaluableDateMessage = (startOn: string | null): string =>
  startOn
    ? `Revalue a month-end, or the books' start (${fxDayText(startOn)}).`
    : 'Revalue a month-end.'

/** A picked rate that isn't one of the date's: withdrawn, too old, too new or another currency. */
export const rateNotOfferedMessage = (currency: string, on: string): string =>
  `That ${currency} rate can't revalue ${fxDayText(on)}. Pick one dated ${fxDayText(on)} or the 7 days before.`

/**
 * A balance whose revalued naira would be past what can be stored (₦999,999,999,999.99): almost
 * always a rate typed wrong.
 */
export const revaluationTooLargeMessage = (account: string, currency: string): string =>
  `${account} at that ${currency} rate is more than Vento Real Estate can store. Check the rate.`

/** A refunds payable unit's label: "SUB-0098 · Refunds payable". */
export const saleUnitLabel = (sale: string, accountName: string): string =>
  `${sale} · ${accountName}`

/** When the unit that overflowed isn't known: still a whole sentence. */
export const REVALUATION_TOO_LARGE_FALLBACK =
  'A foreign balance is too large to revalue at that rate. Check the rate.'

/** When the account that's off isn't known: what to do about it. */
export const REVALUATION_ACCOUNT_OFF_FALLBACK =
  'An account that holds foreign money is archived or switched off for this company. Turn it back on in the chart of accounts, or move its balance first.'

/**
 * The close checklist's revaluation item (decision 0078): a rate missing wins, then a balance too
 * large to work out at the rate, then what would move.
 * "1 foreign balance isn't at the 31 Dec 2026 rate · net gain ₦189,000.00".
 */
export function revaluationCheckText(o: {
  through: string
  units: number
  changed: number
  /** The differences' net, signed (debit-positive: positive is a gain). */
  net: string
  missing: readonly string[]
  tooLarge?: { account: string; currency: string } | null
}): string {
  if (o.missing.length > 0) return ratesMissingMessage(o.missing, o.through)
  if (o.tooLarge) return revaluationTooLargeMessage(o.tooLarge.account, o.tooLarge.currency)
  if (o.units === 0) return `No foreign balances at ${fxDayText(o.through)}.`
  const day = fxDayText(o.through)
  if (o.changed === 0) return `Foreign balances are at the ${day} rate.`
  const what = o.changed === 1 ? "foreign balance isn't" : "foreign balances aren't"
  // The net, as the run page totals it: a gain credits FX gains, a loss debits them.
  const net = new Decimal(o.net)
  const sign = net.isZero() ? 'net' : net.isNegative() ? 'net loss' : 'net gain'
  return `${o.changed} ${what} at the ${day} rate · ${sign} ${moneyText(net.abs().toFixed(2), 'NGN')}`
}

/** The checklist link's words: "Revalue at 31 Dec 2026". */
export const revalueAtText = (on: string): string => `Revalue at ${fxDayText(on)}`

/** An archived company: its books stay readable, nothing moves. */
export const revaluationArchivedMessage = (company: string): string =>
  `${company} is archived, so its balances can't be revalued.`
