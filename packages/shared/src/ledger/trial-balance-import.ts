import { z } from 'zod'
import { Decimal, toMoneyString } from '../common/decimal'
import { FX_RATE_SOURCES, type FxRateSource } from '../sales/catalog'
import { ACCOUNT_CODE_PATTERN } from './enums'

// A trial balance row from the old books (Finance slice 3 plan §4, decision 0033): every cell
// arrives as text and is parsed here, by the browser for the problem list and again by the server,
// which never trusts the browser's reading. Debit and credit are naira; a foreign bank account's
// row also carries its currency amount, rate, rate date and rate source, and its naira must be the
// amount at the rate, rounded half up to the kobo.

const cell = (max: number) => z.string().max(max).optional()

export const trialBalanceRow = z.strictObject({
  row: z.number().int().min(1),
  code: z.string().max(20),
  project: cell(120),
  /** The other company of an intercompany row, by name (Due to / Due from related companies). */
  otherCompany: cell(200),
  debit: cell(30),
  credit: cell(30),
  currencyAmount: cell(30),
  rate: cell(30),
  rateDate: cell(30),
  rateSource: cell(30),
  memo: cell(200),
})
export type TrialBalanceRow = z.infer<typeof trialBalanceRow>

export type ParsedTrialBalanceRow = {
  row: number
  code: string
  project: string | null
  otherCompany: string | null
  side: 'debit' | 'credit'
  /** Naira, 2 dp. */
  ngn: string
  /** Foreign rows only: the currency amount (unsigned) with its rate, source and date. */
  foreign: { amount: string; rate: string; source: FxRateSource; date: string } | null
  memo: string | null
}

export type TrialBalanceProblem = { row: number; field: string; message: string }

export type ParseResult =
  | { ok: true; value: ParsedTrialBalanceRow }
  | { ok: false; problems: TrialBalanceProblem[] }

const blank = (v: string | undefined) => v === undefined || v.trim() === ''

/** "₦1,250,000.50" or "1 250 000" → a non-negative 2-dp amount, or null when unreadable. */
export function readAmount(raw: string): string | null {
  const text = raw.trim().replace(/[₦,\s]/g, '')
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(text)) return null
  return toMoneyString(text)
}

const RATE = /^\d{1,12}(\.\d{1,6})?$/

function readDate(raw: string): string | null {
  const text = raw.trim()
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  const dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text)
  const [y, m, d] = iso
    ? [iso[1], iso[2], iso[3]]
    : dmy
      ? [dmy[3], dmy[2]?.padStart(2, '0'), dmy[1]?.padStart(2, '0')]
      : []
  if (!y || !m || !d) return null
  const day = `${y}-${m}-${d}`
  const parsed = new Date(`${day}T00:00:00Z`)
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day ? null : day
}

const SOURCE_WORDS: Readonly<Record<string, FxRateSource>> = {
  cbn: 'cbn_official',
  cbn_official: 'cbn_official',
  'cbn official': 'cbn_official',
  bank: 'bank',
  manual: 'manual',
}

function readSource(raw: string): FxRateSource | null {
  const key = raw.trim().toLowerCase()
  const source = SOURCE_WORDS[key]
  return source && (FX_RATE_SOURCES as readonly string[]).includes(source) ? source : null
}

function sideAndAmount(r: TrialBalanceRow, problem: (field: string, message: string) => void) {
  const debit = blank(r.debit) ? '0.00' : readAmount(r.debit ?? '')
  const credit = blank(r.credit) ? '0.00' : readAmount(r.credit ?? '')
  if (debit === null) problem('debit', 'Enter the debit as an amount, like 1250000.00')
  if (credit === null) problem('credit', 'Enter the credit as an amount, like 1250000.00')
  if (debit === null || credit === null) return null
  const dr = new Decimal(debit).gt(0)
  const cr = new Decimal(credit).gt(0)
  if (dr && cr) problem('credit', 'Enter a debit or a credit, not both')
  else if (!dr && !cr) problem('debit', 'Enter a debit or a credit')
  else return dr ? { side: 'debit' as const, ngn: debit } : { side: 'credit' as const, ngn: credit }
  return null
}

function foreignOf(
  r: TrialBalanceRow,
  ngn: string | null,
  problem: (field: string, message: string) => void,
): ParsedTrialBalanceRow['foreign'] | undefined {
  const parts = [r.currencyAmount, r.rate, r.rateDate, r.rateSource]
  if (parts.every(blank)) return null
  if (parts.some(blank)) {
    problem('rate', 'Enter the currency amount, rate, rate date and rate source together')
    return undefined
  }
  const amount = readAmount(r.currencyAmount ?? '')
  const rateText = (r.rate ?? '').trim()
  const rate = RATE.test(rateText) && new Decimal(rateText).gt(0) ? new Decimal(rateText) : null
  const date = readDate(r.rateDate ?? '')
  const source = readSource(r.rateSource ?? '')
  if (amount === null || new Decimal(amount).isZero()) {
    problem('currencyAmount', 'Enter the currency amount, like 12600.00')
  }
  if (!rate) problem('rate', 'Enter the rate, like 1960 or 1960.25')
  if (!date) problem('rateDate', 'Enter the rate date, like 2026-11-30')
  if (!source) problem('rateSource', 'Enter CBN, Bank or Manual')
  if (amount === null || !rate || !date || !source || new Decimal(amount).isZero()) return undefined
  if (ngn !== null && !new Decimal(amount).times(rate).toDecimalPlaces(2).eq(ngn)) {
    const at = toMoneyString(new Decimal(amount).times(rate))
    problem('rate', `${amount} at ${rate.toFixed(6)} is ₦${at}, not ₦${ngn}`)
    return undefined
  }
  return { amount, rate: rate.toFixed(6), source, date }
}

/**
 * One row's cells, read. Problems name the row and the field ("Row 14: Enter a debit or a
 * credit"); a row with any problem gives no value. Whether the code is an account that is on in
 * the company, and the project one of its projects, needs the database: the server checks those.
 */
export function parseTrialBalanceRow(r: TrialBalanceRow): ParseResult {
  const problems: TrialBalanceProblem[] = []
  const problem = (field: string, message: string) => problems.push({ row: r.row, field, message })
  const code = r.code.trim()
  if (!ACCOUNT_CODE_PATTERN.test(code)) problem('code', 'Enter an account code, like 6150')
  const amount = sideAndAmount(r, problem)
  const foreign = foreignOf(r, amount?.ngn ?? null, problem)
  if (problems.length > 0 || !amount || foreign === undefined) return { ok: false, problems }
  const memo = (r.memo ?? '').trim()
  const project = (r.project ?? '').trim()
  const otherCompany = (r.otherCompany ?? '').trim()
  return {
    ok: true,
    value: {
      row: r.row,
      code,
      project: project === '' ? null : project,
      otherCompany: otherCompany === '' ? null : otherCompany,
      side: amount.side,
      ngn: amount.ngn,
      foreign,
      memo: memo === '' ? null : memo,
    },
  }
}
