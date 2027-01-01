import {
  type BalanceCheck,
  type BankItemKind,
  balanceCheckWords,
  type Currency,
  Decimal,
  dueDateText,
  moneyText,
  type StatementLineRow,
  type StatementRow,
  type StatementTab,
} from '@vento/shared'
import type { StatusTone } from '@vento/ui/components/status-badge'
import { formatDate } from '@vento/ui/lib/format'

/*
 * The bank statement screens' words (Finance slice 14 plan §7). The proposal, match and refusal
 * words are the API's (`@vento/shared` statements/words.ts); these are the screens' own. Pure, so
 * they're tested without rendering. "Company", never "entity" (decision 0018).
 */

export const STATEMENT_COPY = {
  importTitle: 'Import statement',
  pageTitle: 'Match bank statement',
  back: 'Bank accounts',
  privacy: 'Only the columns you match are sent. The file stays on your device.',
  promise: "Choose the bank's CSV or Excel export. Save .xls or PDF exports as .xlsx or CSV first.",
  pickAccount: 'Bank account',
  pickAccountHint: 'The account this statement is for.',
  noAccounts: 'Add a bank account first. Statements are imported into bank accounts.',
  columnsAsLast: 'Columns as last time',
  change: 'Change',
  changeColumns: 'Change the columns',
  loadError: "This statement couldn't load. Check your connection and try again.",
  gone: "This statement isn't here any more. It may have been undone.",
  linesError: "These lines couldn't load. Check your connection and try again.",
  checkAgain: 'Check again',
  checked: (n: number) =>
    n === 0
      ? 'Checked again. Nothing changed.'
      : `Checked again · ${n} ${n === 1 ? 'line' : 'lines'} changed`,
  undo: 'Undo import',
  undoTitle: 'Undo this import?',
  undoBody:
    'Every line from this file is removed. Nothing has been matched, so nothing in the books changes. You can import the file again.',
  undone: 'Import undone',
  moreActions: 'More actions for this statement',
  findBuyer: 'Find buyer',
  notBuyer: 'Not buyer money',
  recordItem: 'Record bank item',
  confirm: 'Confirm',
  review: 'Review',
  link: 'Link',
  leave: 'Leave for later',
  notMatchedR1: 'Not matched in Release 1',
  offline: "You're offline. Importing and confirming wait until you're back.",
  statementTo: 'Statement to',
  closing: 'Closing balance',
  closingHint: 'As printed at the end of the statement.',
  skipRow: 'Skip row',
  unskip: 'Keep row',
  importing: 'Importing lines…',
  checking: 'Checking lines…',
  askAccounting: 'Ask someone with Accounting to record this.',
  lineGone: "This line isn't on this tab any more.",
  sheetsLabel: 'Statements',
  statementsTitle: (account: string) => `Statements · ${account}`,
  statementsEmpty: 'No statements yet. Import one from ⋯ on the account.',
  statementsError: "The statements couldn't load. Check your connection and try again.",
} as const

/** The empty words per tab. */
export const TAB_EMPTY: Readonly<Record<StatementTab, string>> = {
  exact: 'No exact matches. Lines that need you are under Check.',
  check: 'Nothing to check. Lines the rules are unsure of wait here.',
  unmatched: 'Every credit is placed. Credits the rules find nothing for wait here.',
  debits: 'No money out on this statement.',
  done: 'Nothing matched yet. Lines you confirm, link or record show here.',
}

/** A tab with nothing in it; Exact after its lines were confirmed says so. */
export function tabEmptyText(tab: StatementTab, counts: Record<StatementTab, number>): string {
  if (tab === 'exact' && counts.done > 0) return 'All exact matches confirmed.'
  return TAB_EMPTY[tab]
}

/** "Wema Bank ··6789 · 1–31 Dec 2026 · 42 lines · imported 09:14 by Aisha Bello". */
export function statementLine(s: StatementRow): string {
  return [
    s.account.label,
    periodText(s.periodFrom, s.periodTo),
    `${s.lines.toLocaleString('en-NG')} ${s.lines === 1 ? 'line' : 'lines'}`,
    `imported ${importedAtText(s.importedAt)} by ${s.importedBy}`,
  ].join(' · ')
}

const LAGOS_TIME = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

/** "09:14" today, else "28 Dec 2026". */
export function importedAtText(iso: string, now = new Date()): string {
  const day = formatDate(iso)
  return day === formatDate(now.toISOString()) ? LAGOS_TIME.format(new Date(iso)) : day
}

/** "1–31 Dec 2026", "25 Nov – 31 Dec 2026", "28 Dec 2026". */
export function periodText(from: string, to: string): string {
  if (from === to) return dueDateText(to)
  const [fy, fm, fd] = from.split('-')
  const [ty, tm] = to.split('-')
  if (fy === ty && fm === tm) return `${Number(fd)}–${dueDateText(to)}`
  if (fy === ty) return `${dueDateText(from).replace(/ \d{4}$/, '')} – ${dueDateText(to)}`
  return `${dueDateText(from)} – ${dueDateText(to)}`
}

/** The balance chip's tone and words. */
export function balanceChip(b: BalanceCheck): { tone: StatusTone; text: string } | null {
  if (b.state === 'unavailable') return null
  return { tone: b.state === 'agrees' ? 'emerald' : 'rose', text: balanceCheckWords(b) }
}

/**
 * Under the chip: "Statement to 31 Dec · 6 lines to match · ₦50.00 dated 1 Jan 2027". What still
 * explains a difference, in the order a person clears it.
 */
export function balanceDetail(b: BalanceCheck, periodTo: string): string {
  if (b.state === 'unavailable') return b.words
  const parts = [`Statement to ${dueDateText(periodTo)}`]
  // Which way it differs: the bank's figure and the books' side by side.
  if (b.state === 'differs') {
    parts.push(
      `bank ${moneyText(b.statement, b.currency)} · books ${moneyText(b.ledger, b.currency)}`,
    )
  }
  if (b.toMatch.count > 0) parts.push(`${countOf(b.toMatch.count, 'line')} to match`)
  if (b.debitsOpen.count > 0) parts.push(`${countOf(b.debitsOpen.count, 'debit')} to record`)
  if (b.moved.count > 0 && b.moved.on) {
    const money = moneyText(b.moved.total.replace(/^-/, ''), b.currency)
    parts.push(`${money} dated ${dueDateText(b.moved.on)}, after the statement`)
  }
  return parts.join(' · ')
}

const countOf = (n: number, word: string) =>
  `${n.toLocaleString('en-NG')} ${n === 1 ? word : `${word}s`}`

/** "Confirm 31 exact matches · ₦96,400,000.00". */
export const confirmAllText = (count: number, total: string) =>
  `Confirm ${count.toLocaleString('en-NG')} exact ${count === 1 ? 'match' : 'matches'} · ${moneyText(total, 'NGN')}`

/** "Confirming 25 of 31…". */
export const confirmingText = (done: number, total: number) =>
  total === 0
    ? 'Getting the exact matches…'
    : `Confirming ${done.toLocaleString('en-NG')} of ${total.toLocaleString('en-NG')}…`

/** The toast: "31 matched · 2 receipts issued and emailed", with what was skipped. */
export function confirmedText(matched: number, receipts: number, skipped: number): string {
  const parts = [`${matched.toLocaleString('en-NG')} matched`]
  if (receipts > 0) parts.push(`${countOf(receipts, 'receipt')} issued and emailed`)
  if (skipped > 0) parts.push(`${skipped.toLocaleString('en-NG')} skipped`)
  return parts.join(' · ')
}

/** The line's amount, money in or out: "₦2,479,167.00" or "−₦2,350.00". */
export function lineAmountText(l: Pick<StatementLineRow, 'amount' | 'currency' | 'direction'>) {
  const money = moneyText(l.amount, l.currency)
  return l.direction === 'debit' ? `−${money}` : money
}

/** "28 Dec 2026 · ₦2,479,167.00 · TRF ADAEZE OKONK SUB-0142": a line's button name. */
export const lineName = (l: StatementLineRow) =>
  [dueDateText(l.lineOn), lineAmountText(l), l.narration].join(' · ')

/** The Match to column: the proposal's or what became of it. */
export function matchToText(l: StatementLineRow): string {
  if (l.match) return l.matchWords ?? ''
  if (l.clearing) return clearingText(l.clearing)
  return l.proposalWords
}

/** A drafted journal has no JE number until it posts: who drafted it, and where it stands. */
export const clearingText = (c: NonNullable<StatementLineRow['clearing']>) =>
  c.waiting
    ? `Clearing journal by ${c.by}, waiting for approval`
    : `Clearing journal drafted by ${c.by}`

/** Money out on or before the day the books start is in the opening balances: nothing to record. */
export const recordable = (
  l: Pick<StatementLineRow, 'direction' | 'proposal' | 'match' | 'clearing'>,
) =>
  l.direction === 'debit' &&
  l.proposal !== 'before_start' &&
  l.match === null &&
  l.clearing === null

/** The template a line starts on: WHT or interest when the bank says so, else charges. */
export function likelyItem(l: Pick<StatementLineRow, 'direction' | 'narration'>): BankItemKind {
  if (l.direction === 'credit') return 'interest_received'
  return /\bW\.?H\.?T\b|WITHHOLDING/i.test(l.narration) ? 'wht_deducted' : 'bank_charges'
}

/** The line's chip on the queue and the Done tab. */
export function lineTone(l: Pick<StatementLineRow, 'match' | 'proposal'>): StatusTone {
  if (l.match) return 'emerald'
  if (l.proposal === 'check') return 'amber'
  if (l.proposal === 'before_start') return 'slate'
  if (l.proposal === 'none') return 'amber'
  return 'blue'
}

/** "12 lines already imported", "3 rows without an amount left out": the preview strip. */
export function previewStrip(p: { lines: number; alreadyImported: number; leftOut: number }) {
  const parts = [countOf(p.lines, 'line')]
  if (p.alreadyImported > 0) parts.push(`${countOf(p.alreadyImported, 'line')} already imported`)
  if (p.leftOut > 0) parts.push(`${countOf(p.leftOut, 'row')} without an amount left out`)
  return parts.join(' · ')
}

/** "Import 42 lines". */
export const importButton = (n: number) => `Import ${countOf(n, 'line')}`

/** "Credits ₦96,400,000.00 · Debits ₦2,350.00": the person's check on a swapped mapping. */
export function totalsText(
  credits: { count: number; total: string },
  debits: { count: number; total: string },
  currency: Currency,
) {
  return `${countOf(credits.count, 'credit')} · ${moneyText(credits.total, currency)} · ${countOf(debits.count, 'debit')} · ${moneyText(debits.total, currency)}`
}

/** "Records ₦2,350.00 bank charges from Wema Bank ··6789 on 28 Dec 2026". */
export function bankItemWords(
  kind: BankItemKind,
  l: Pick<StatementLineRow, 'amount' | 'currency' | 'lineOn'>,
  account: string,
): string {
  const money = moneyText(l.amount, l.currency)
  const day = dueDateText(l.lineOn)
  if (kind === 'interest_received')
    return `Records ${money} interest received into ${account} on ${day}`
  if (kind === 'wht_deducted')
    return `Records ${money} WHT the bank deducted from ${account} on ${day}`
  return `Records ${money} bank charges from ${account} on ${day}`
}

/** "Record ₦2,350.00 bank charges". */
export function bankItemButton(
  kind: BankItemKind,
  l: Pick<StatementLineRow, 'amount' | 'currency'>,
): string {
  const money = moneyText(l.amount, l.currency)
  if (kind === 'interest_received') return `Record ${money} interest`
  if (kind === 'wht_deducted') return `Record ${money} WHT`
  return `Record ${money} bank charges`
}

/** A signed decimal text is below zero. */
export const isNegative = (v: string) => new Decimal(v).lt(0)
