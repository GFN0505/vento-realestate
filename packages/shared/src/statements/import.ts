import { Decimal } from '../common/decimal'
import { parseDateCell, parseMoneyText } from '../import/cells'

// Bank statement import (Finance slice 14 plan §2 rules 2–4, §5; decision 0094): the fields a
// statement maps, the headings Nigerian banks use for them (unverified until the pilot's files
// are checked, plan §13 Q5), the mapping rule, and how one row is read. Pure: the browser's
// preview suggests with it and the server reads every staged row again with the same rules. A
// bank's figure is evidence: a row that can't be read is skipped, never edited.

export const STATEMENT_FIELDS = [
  'date',
  'narration',
  'credit',
  'debit',
  'amount',
  'balance',
  'reference',
] as const
export type StatementField = (typeof STATEMENT_FIELDS)[number]

export const STATEMENT_FIELD_LABELS: Readonly<Record<StatementField, string>> = {
  date: 'Date',
  narration: 'Narration',
  credit: 'Credit',
  debit: 'Debit',
  amount: 'Amount',
  balance: 'Balance',
  reference: 'Reference',
}

/** Characters per cell a statement field may carry. */
export const STATEMENT_CELL_LIMITS: Readonly<Record<StatementField, number>> = {
  date: 40,
  narration: 500,
  credit: 40,
  debit: 40,
  amount: 40,
  balance: 40,
  reference: 100,
}

/** Two columns (Credit and Debit) or one signed Amount (`-`, or `DR`/`CR` after it). */
export const STATEMENT_STYLES = ['two_columns', 'signed'] as const
export type StatementStyle = (typeof STATEMENT_STYLES)[number]

/**
 * The headings each field goes by, lower case, spaces collapsed (plan §5, *unverified*). "Value
 * date" is deliberately absent: the bank's posting day is the one that dedupes and dates.
 */
export const STATEMENT_SYNONYMS: Readonly<Record<StatementField, readonly string[]>> = {
  date: [
    'date',
    'trans date',
    'trans. date',
    'tran date',
    'transaction date',
    'posted date',
    'date posted',
    'posting date',
    'txn date',
  ],
  narration: [
    'narration',
    'description',
    'remarks',
    'details',
    'particulars',
    'transaction details',
  ],
  credit: ['credit', 'credits', 'deposit', 'deposits', 'lodgement', 'lodgements', 'money in'],
  debit: ['debit', 'debits', 'withdrawal', 'withdrawals', 'money out'],
  amount: ['amount', 'transaction amount'],
  balance: ['balance', 'running balance', 'book balance', 'closing balance', 'available balance'],
  reference: [
    'reference',
    'ref',
    'ref no',
    'ref. no',
    'reference no',
    'chq no',
    'chq. no',
    'cheque no',
    'tran id',
    'transaction id',
  ],
}

/** A heading as the synonyms compare it. */
export const headingKey = (h: string): string => h.trim().toLowerCase().replace(/\s+/g, ' ')

/** The field a heading names, or null. */
export function fieldOfHeading(heading: string): StatementField | null {
  const key = headingKey(heading)
  for (const f of STATEMENT_FIELDS) if (STATEMENT_SYNONYMS[f].includes(key)) return f
  return null
}

export type StatementMappingShape = Partial<Record<StatementField, unknown>>

/** The style a mapping implies: Amount mapped means signed; else two columns. */
export function styleOf(mapping: StatementMappingShape): StatementStyle {
  return mapping.amount !== undefined ? 'signed' : 'two_columns'
}

/**
 * Date, Narration and either Credit and Debit, or Amount (not both styles). BAD_REQUEST
 * `mapping_incomplete` in the words, else null.
 */
export function statementMappingProblem(
  mapping: StatementMappingShape,
): { code: 'mapping_incomplete'; message: string } | null {
  const has = (f: StatementField) => mapping[f] !== undefined
  const twoColumns = has('credit') && has('debit')
  const signed = has('amount')
  const ok =
    has('date') &&
    has('narration') &&
    (twoColumns || signed) &&
    !(signed && (has('credit') || has('debit')))
  return ok
    ? null
    : {
        code: 'mapping_incomplete',
        message: 'Map a column to Date, Narration and either Credit and Debit or Amount.',
      }
}

export type StatementCells = Partial<Record<StatementField, string>>

export type LineDirection = 'credit' | 'debit'

/** One row read: a line, a row with no amount (left out and counted), or a problem. */
export type ReadRow =
  | {
      kind: 'line'
      lineOn: string
      narration: string
      reference: string | null
      direction: LineDirection
      amount: string
      /** Signed; null without a balance column. */
      balance: string | null
    }
  | { kind: 'no_amount' }
  | { kind: 'problem'; code: StatementRowProblem; message: string }

export const STATEMENT_ROW_PROBLEMS = [
  'date_unreadable',
  'date_in_future',
  'amount_unreadable',
  'both_filled',
  'balance_unreadable',
  'narration_missing',
  'narration_too_long',
  'reference_too_long',
  'balance_break',
] as const
export type StatementRowProblem = (typeof STATEMENT_ROW_PROBLEMS)[number]

/** "02/01/2027 10:15", "02-Jan-2027 10:15:00 AM": the time part goes, the day stays. */
const TIME_PART = /[ T]\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?(\s*[AP]M)?$/i

/** Blank, `0.00` and a lone dash all mean "this column isn't used on this row". */
function emptyAmount(text: string | undefined): boolean {
  const t = (text ?? '').trim()
  if (t === '' || /^[-–—]$/.test(t)) return true
  const read = parseMoneyText(t)
  return read?.ok === true && new Decimal(read.value).isZero()
}

/** A positive amount to the kobo, or null when it can't be read (or has more than 2 places). */
/** What numeric(14,2) holds: 12 whole digits. */
const COLUMN_LIMIT = new Decimal('1000000000000')

function positiveAmount(text: string): string | null {
  const read = parseMoneyText(text)
  if (!read?.ok || read.rounded) return null
  const d = new Decimal(read.value)
  return d.gt(0) && d.lt(COLUMN_LIMIT) ? read.value : null
}

/** "-1,234.00", "(1,234.00)", "1,234.00 DR" (overdrawn) or "1,234.00 CR": signed, to the kobo. */
export function readBalance(text: string | undefined): string | null | 'unreadable' {
  let t = (text ?? '').trim()
  if (t === '') return null
  let negative = false
  const suffix = /\s*(DR|CR)$/i.exec(t)
  if (suffix) {
    negative = suffix[1]?.toUpperCase() === 'DR'
    t = t.slice(0, suffix.index).trim()
  }
  if (/^\(.*\)$/.test(t)) {
    negative = true
    t = t.slice(1, -1)
  } else if (/^[-–—]/.test(t) && t.length > 1) {
    negative = true
    t = t.slice(1)
  }
  const read = parseMoneyText(t)
  if (!read?.ok || read.rounded) return 'unreadable'
  const d = new Decimal(read.value)
  if (d.gte(COLUMN_LIMIT)) return 'unreadable'
  return (negative && !d.isZero() ? d.negated() : d).toFixed(2)
}

/** A signed amount cell: its direction and size, or null when blank or nil. */
function signedAmount(
  text: string | undefined,
): { direction: LineDirection; amount: string } | null | 'unreadable' {
  let t = (text ?? '').trim()
  if (emptyAmount(t)) return null
  let direction: LineDirection = 'credit'
  const suffix = /\s*(DR|CR)$/i.exec(t)
  if (suffix) {
    direction = suffix[1]?.toUpperCase() === 'DR' ? 'debit' : 'credit'
    t = t.slice(0, suffix.index).trim()
  } else if (/^\(.*\)$/.test(t)) {
    direction = 'debit'
    t = t.slice(1, -1)
  } else if (/^[-–—]/.test(t)) {
    direction = 'debit'
    t = t.slice(1).trim()
  }
  const amount = positiveAmount(t)
  return amount ? { direction, amount } : 'unreadable'
}

const PROBLEM_WORDS: Readonly<Record<StatementRowProblem, string>> = {
  date_unreadable: "The date can't be read. Dates are read day first (02/01/2027 is 2 Jan 2027).",
  date_in_future: 'The date is after today.',
  amount_unreadable: "The amount can't be read. Use digits with two decimal places at most.",
  both_filled: 'Both Credit and Debit are filled. A line is one or the other.',
  balance_unreadable: "The balance can't be read.",
  narration_missing: 'The narration is empty.',
  narration_too_long: 'The narration is longer than 500 characters.',
  reference_too_long: 'The reference is longer than 100 characters.',
  balance_break: "The balance doesn't follow from the line before.",
}

const problem = (code: StatementRowProblem): ReadRow => ({
  kind: 'problem',
  code,
  message: PROBLEM_WORDS[code],
})

/** One row of a statement as the server stores it (plan §2 rule 2). `today` is Lagos today. */
export function readStatementRow(
  cells: StatementCells,
  style: StatementStyle,
  today: string,
): ReadRow {
  let found: { direction: LineDirection; amount: string } | null
  if (style === 'signed') {
    const s = signedAmount(cells.amount)
    if (s === 'unreadable') return problem('amount_unreadable')
    found = s
  } else {
    const creditEmpty = emptyAmount(cells.credit)
    const debitEmpty = emptyAmount(cells.debit)
    if (!creditEmpty && !debitEmpty) return problem('both_filled')
    if (creditEmpty && debitEmpty) {
      found = null
    } else {
      const text = creditEmpty ? (cells.debit ?? '') : (cells.credit ?? '')
      const amount = positiveAmount(text)
      if (!amount) return problem('amount_unreadable')
      found = { direction: creditEmpty ? 'debit' : 'credit', amount }
    }
  }
  // "Opening balance", "Total", footers: no amount, left out and counted.
  if (!found) return { kind: 'no_amount' }
  const date = parseDateCell((cells.date ?? '').trim().replace(TIME_PART, ''))
  if (!date?.ok) return problem('date_unreadable')
  if (date.value > today) return problem('date_in_future')
  const narration = (cells.narration ?? '').trim().replace(/\s+/g, ' ')
  if (narration === '') return problem('narration_missing')
  if (narration.length > 500) return problem('narration_too_long')
  const reference = (cells.reference ?? '').trim()
  if (reference.length > 100) return problem('reference_too_long')
  const balance = readBalance(cells.balance)
  if (balance === 'unreadable') return problem('balance_unreadable')
  return {
    kind: 'line',
    lineOn: date.value,
    narration,
    reference: reference === '' ? null : reference,
    direction: found.direction,
    amount: found.amount,
    balance,
  }
}

/** What a line's dedupe key is made of: account, day, direction, amount, narration, balance. */
export function lineKeyText(
  accountId: string,
  l: Pick<
    Extract<ReadRow, { kind: 'line' }>,
    'lineOn' | 'direction' | 'amount' | 'narration' | 'balance'
  >,
): string {
  const narration = l.narration.toUpperCase().replace(/\s+/g, ' ').trim()
  return [accountId, l.lineOn, l.direction, l.amount, narration, l.balance ?? ''].join('\u001f')
}

/** Each key's count among identical keys so far, in file order: 1, 2, … */
export function occurrences(keys: readonly string[]): number[] {
  const seen = new Map<string, number>()
  return keys.map((k) => {
    const n = (seen.get(k) ?? 0) + 1
    seen.set(k, n)
    return n
  })
}

type Balanced = { amount: string; direction: LineDirection; balance: string | null }

const signed = (l: Balanced) =>
  l.direction === 'credit' ? new Decimal(l.amount) : new Decimal(l.amount).negated()

/**
 * The running-balance check (plan §2 rule 2): with a balance column, each line's balance follows
 * from the one before it in the file, oldest first or newest first (the file's own order decides,
 * from its first two lines). The indexes of the lines that don't follow; none without balances.
 */
export function balanceBreaks(
  lines: readonly Balanced[],
  /**
   * Indexes of lines that follow a row left out of the chain (skipped, or not read): the chain
   * starts again there, so one skipped row doesn't break every line after it.
   */
  restarts: ReadonlySet<number> = new Set(),
): {
  order: 'oldest_first' | 'newest_first'
  breaks: number[]
} {
  const withBalance = lines.every((l) => l.balance !== null)
  if (!withBalance || lines.length < 2) return { order: 'oldest_first', breaks: [] }
  const follows = (prev: Balanced, next: Balanced, order: 'oldest_first' | 'newest_first') => {
    const p = new Decimal(prev.balance ?? '0')
    const n = new Decimal(next.balance ?? '0')
    // Oldest first: next = prev + next's amount. Newest first: prev = next + prev's amount.
    return order === 'oldest_first' ? p.plus(signed(next)).eq(n) : n.plus(signed(prev)).eq(p)
  }
  // The file's order from its first two lines that are next to each other.
  let first = 1
  while (first < lines.length - 1 && restarts.has(first)) first++
  const a = lines[first - 1] as Balanced
  const b = lines[first] as Balanced
  const order = follows(a, b, 'oldest_first')
    ? 'oldest_first'
    : follows(a, b, 'newest_first')
      ? 'newest_first'
      : 'oldest_first'
  const breaks: number[] = []
  for (let i = 1; i < lines.length; i++) {
    const prev = lines[i - 1]
    const next = lines[i]
    if (restarts.has(i)) continue
    if (prev && next && !follows(prev, next, order)) breaks.push(i)
  }
  return { order, breaks }
}

/** The words for a balance break, naming the two file rows. */
export function balanceBreakMessage(row: number, previousRow: number): string {
  return `Line ${row}'s balance doesn't follow from line ${previousRow}. Check that Credit and Debit are the right way round.`
}

/**
 * The statement's opening and closing balances from a balance column: the closing is the balance
 * after the last line in date order (the file's order breaks ties), the opening is the first
 * line's balance less (or plus) its own amount. Null without a balance column.
 */
export function balancesOf(
  lines: readonly (Balanced & { lineOn: string })[],
  order: 'oldest_first' | 'newest_first',
): { opening: string; closing: string } | null {
  if (lines.length === 0 || lines.some((l) => l.balance === null)) return null
  const chronological = order === 'oldest_first' ? lines : [...lines].reverse()
  const first = chronological[0]
  const last = chronological.at(-1)
  if (!first || !last) return null
  return {
    opening: new Decimal(first.balance ?? '0').minus(signed(first)).toFixed(2),
    closing: new Decimal(last.balance ?? '0').toFixed(2),
  }
}

/**
 * The cash-deposit words (plan §13 Q4, owner): product configuration, not statutory. A line whose
 * narration holds one is never Exact and is recorded with method Cash, so the AML cash limits
 * (statutory rules) hold it when it's over.
 */
export const CASH_DEPOSIT_WORDS = [
  'CASH DEP',
  'CSH DEP',
  'CASH DEPOSIT',
  'CASH LODGEMENT',
  'CASH LODG',
] as const

export function looksLikeCash(narration: string): boolean {
  const upper = narration.toUpperCase().replace(/\s+/g, ' ')
  return CASH_DEPOSIT_WORDS.some((w) => upper.includes(w))
}
