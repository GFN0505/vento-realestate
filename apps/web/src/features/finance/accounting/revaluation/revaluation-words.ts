import {
  type FxCurrency,
  fxDayText,
  moneyText,
  monthLabel,
  type RevaluationCompany,
  type RevaluationUnit,
  type RunSummary,
} from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'

/*
 * Revaluation's words on screen (Finance slice 7 plan §7). Refusals, notices and the
 * never-revalued note come from the shared fx-words, so the page says what the server would.
 */

export const REVALUATION_COPY = {
  title: 'Revaluation',
  pick: 'Pick a company to revalue its foreign balances.',
  date: 'Date',
  rates: 'Closing rates',
  change: 'Change',
  balances: 'Foreign balances',
  post: 'Post revaluation',
  posting: 'Posting…',
  loadError: "Revaluation couldn't load. Check your connection and try again.",
  previewError: "The balances couldn't load. Check your connection and try again.",
  runError: "This run's inputs couldn't load. Check your connection and try again.",
  changed: 'The balances changed since you looked. Check the figures and post again.',
  lookAgain: 'Look again',
  runs: 'Posted runs',
  noRuns: 'No revaluations yet. Each one posts a single entry you can open from here.',
  seeInputs: 'See inputs',
  notRevalued: 'Not revalued yet',
  noBalances: 'No foreign balances on this date, so there is nothing to revalue.',
  offline: "You're offline. Post when you're back online.",
  noRate: 'No rate',
  /** A picked rate the server no longer offers (removed or withdrawn meanwhile). */
  pickGone: 'That rate was removed or withdrawn; showing the offered one.',
  /** A company outside the person's companies, or one that no longer exists. */
  notFound: "This company isn't one you can see. Pick another company at the top.",
  booksError: "Where the books' posting stands couldn't load. Check your connection and try again.",
  openLocking: 'Open Month locking',
} as const

/** A missing rate, for someone who can't add one. */
export const noRateViewOnlyText = (currency: FxCurrency) =>
  `No ${currency} closing rate yet. Someone in Finance adds it.`

/** A locked month whose balances need nothing: "October 2026 is locked. Its balances …". */
export const lockedDoneText = (on: string) =>
  `${monthLabel(on)} is locked. Its balances are already revalued.`

/**
 * An account's name in the parts that must not split when it wraps: "1150-01 Access" +
 * "Bank ··7890", or "SUB-0005" + "· Refunds payable". The page keeps each part on one line.
 */
export function accountParts(label: string): string[] {
  const sale = label.match(/^(.*?) (· [^·]+)$/)
  if (sale?.[1] && sale[2]) return [sale[1], sale[2]]
  const tail = label.match(/^(.*) (\S+ ··\S+)$/)
  if (tail?.[1] && tail[2]) return [tail[1], tail[2]]
  return [label]
}
/** Lagos time, "10:42". */
const clock = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Africa/Lagos',
})

const isZero = (amount: string) => /^-?0(\.0+)?$/.test(amount)
const abs = (amount: string) => amount.replace(/^-/, '')

/**
 * A revaluation difference in words, never colour alone (debit positive: a gain on an asset or a
 * smaller liability): "+₦189,000.00 gain", "−₦135,000.00 loss", "No change".
 */
export function differenceText(difference: string): string {
  if (isZero(difference)) return 'No change'
  const loss = difference.startsWith('-')
  return `${loss ? '−' : '+'}${moneyText(abs(difference), 'NGN')} ${loss ? 'loss' : 'gain'}`
}

export const isLoss = (difference: string) => difference.startsWith('-') && !isZero(difference)
export const isGain = (difference: string) => !difference.startsWith('-') && !isZero(difference)

/** "Gain ₦189,000.00 to 7110 FX gains and losses: unrealised", "Net ₦0.00 …". */
export function totalText(net: string, offsetAccount: string): string {
  const to = offsetAccount ? ` to ${offsetAccount}` : ''
  if (isZero(net)) return `Net ₦0.00${to}`
  return `${isLoss(net) ? 'Loss' : 'Gain'} ${moneyText(abs(net), 'NGN')}${to}`
}

/** One currency's share when more than one moves: "GBP · gain ₦204,000.00". */
export function currencyTotalText(currency: FxCurrency, net: string): string {
  if (isZero(net)) return `${currency} · no change`
  return `${currency} · ${isLoss(net) ? 'loss' : 'gain'} ${moneyText(abs(net), 'NGN')}`
}

/**
 * A balance in its currency, unsigned: a liability's side is in its name. A bank account below
 * nil says so ("£1,200.00 overdrawn"), as a liability that turned into a debit shows its sign.
 */
export function balanceText(u: Pick<RevaluationUnit, 'balance' | 'currency' | 'sale'>): string {
  const money = moneyText(abs(u.balance), u.currency)
  const debit = !u.balance.startsWith('-') && !isZero(u.balance)
  if (u.sale === null) return debit || isZero(u.balance) ? money : `${money} overdrawn`
  return debit ? `−${money}` : money
}

/** Naira, unsigned. */
export const nairaText = (amount: string) => moneyText(abs(amount), 'NGN')

/** A paid balance with naira left: "Paid in full · clears ₦0.01". */
export const settledText = (u: Pick<RevaluationUnit, 'carryingNgn'>) =>
  `Paid in full · clears ${nairaText(u.carryingNgn)}`

/** "4 balances already at this rate". */
export const unchangedText = (n: number) =>
  `${n} ${n === 1 ? 'balance' : 'balances'} already at this rate`

/** The date select's option: "31 Dec 2026", "30 Nov 2026 · revalued", "At the start, 30 Nov 2026". */
export function dateOptionText(d: RevaluationCompany['dates'][number]): string {
  const day = d.kind === 'start' ? `At the start, ${fxDayText(d.on)}` : fxDayText(d.on)
  return d.lastRun ? `${day} · revalued` : day
}

/** "Last revalued 30 Nov 2026 · JE-0204 by Tunde Ola", or "Not revalued yet". */
export function lastRevaluedText(c: Pick<RevaluationCompany, 'history'>): string {
  const last = c.history[0]
  if (!last) return REVALUATION_COPY.notRevalued
  return `Last revalued ${fxDayText(last.on)} · ${last.number} by ${last.by}`
}

/** "JE-0231 · 28 Dec 2026, 10:42 · Tunde Ola". */
export const runPostedText = (r: Pick<RunSummary, 'number' | 'postedAt' | 'by'>) =>
  `${r.number} · ${formatDate(r.postedAt)}, ${clock.format(new Date(r.postedAt))} · ${r.by}`

/** "2 balances · +₦204,000.00 gain". */
export const runMovedText = (r: Pick<RunSummary, 'changed' | 'net'>) =>
  `${r.changed} ${r.changed === 1 ? 'balance' : 'balances'} · ${differenceText(r.net)}`

/** "Revaluation at 31 Oct 2026" for a month-end, "… at the start, 30 Sep 2026". */
export const runDateText = (r: Pick<RunSummary, 'kind' | 'on'>) =>
  r.kind === 'start' ? `At the start, ${fxDayText(r.on)}` : fxDayText(r.on)

/** The post confirmation's title: "Post the revaluation at 31 Oct 2026?" */
export const postTitle = (label: string) => `Post the revaluation at ${label}?`

/** Its button, with the amount: "Post ₦204,000.00 revaluation". */
export const postButtonText = (net: string) =>
  isZero(net) ? REVALUATION_COPY.post : `Post ${nairaText(net)} revaluation`

/** "Open JE-0231". */
export const openEntryText = (number: string) => `Open ${number}`
