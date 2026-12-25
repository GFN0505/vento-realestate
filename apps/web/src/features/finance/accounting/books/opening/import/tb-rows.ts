import { parseTrialBalanceRow, type TrialBalanceProblem, type TrialBalanceRow } from '@vento/shared'
import { type ImportDraft, rowsOf, stagedRows } from '@/features/import/import-draft'
import type { MappedRow } from '@/features/import/mapping'
import { TB_FIELDS, type TbField } from './tb-fields'

/*
 * The mapped rows as `trialBalanceRow`s, read by the shared parser first (plan §4): any problem
 * stops the import here with the row and field, and nothing is sent. The server reads every cell
 * again and also checks the accounts, projects and companies.
 */

const CREDIT_SUFFIX = /\s*cr$/i
const SIDE_SUFFIX = /\s*(cr|dr)$/i

/** "(1,250,000.00)", "-1,250,000.00" and "1,250,000.00 Cr" are credits; anything else a debit. */
function signed(text: string): { side: 'debit' | 'credit'; amount: string } {
  const t = text.trim()
  const negative = /^\(.*\)$/.test(t) || /^[-−–]/.test(t) || CREDIT_SUFFIX.test(t)
  const amount = t
    .replace(/^\((.*)\)$/, '$1')
    .replace(/^[-−–]\s*/, '')
    .replace(SIDE_SUFFIX, '')
  return { side: negative ? 'credit' : 'debit', amount }
}

type Read = { row: TrialBalanceRow; fromAmount: boolean }

/** One mapped row as the server takes it, or a problem the server would raise anyway. */
export function toTrialBalanceRow(
  r: MappedRow,
): (Read & { problem: null }) | { row: null; problem: TrialBalanceProblem } {
  const c = r.cells as Partial<Record<TbField, string>>
  let debit = c.debit
  let credit = c.credit
  if (c.amount) {
    if (debit || credit) {
      return {
        row: null,
        problem: {
          row: r.rowNumber,
          field: 'amount',
          message: 'Enter a debit and credit, or an amount, not both',
        },
      }
    }
    const s = signed(c.amount)
    if (s.side === 'debit') debit = s.amount
    else credit = s.amount
  }
  return {
    problem: null,
    fromAmount: Boolean(c.amount),
    row: {
      row: r.rowNumber,
      code: c.code ?? '',
      ...(c.project && { project: c.project }),
      ...(c.otherCompany && { otherCompany: c.otherCompany }),
      ...(debit && { debit }),
      ...(credit && { credit }),
      ...(c.currencyAmount && { currencyAmount: c.currencyAmount }),
      ...(c.rate && { rate: c.rate }),
      ...(c.rateDate && { rateDate: c.rateDate }),
      ...(c.rateSource && { rateSource: c.rateSource }),
      ...(c.memo && { memo: c.memo }),
    },
  }
}

export type CheckedRows = {
  /** The rows with no problem here, for the server to check against the company. */
  rows: TrialBalanceRow[]
  problems: TrialBalanceProblem[]
  /** Code-less rows a cell names Total: the file's totals line, left out. */
  totals: number
}

const TOTAL = /^\s*(grand\s+)?totals?\b/i

/** Does this row name itself Total? Reads the mapped cells, or the whole file row when given. */
type NamesTotal = (m: MappedRow) => boolean
const byMappedCells: NamesTotal = (m) => Object.values(m.cells).some((v) => TOTAL.test(v))

/**
 * Every row read as the server will read it; problems in file order. A row without a code is
 * a problem unless one of its cells says Total: a forgotten code must never drop a balance.
 */
export function checkRows(
  mapped: readonly MappedRow[],
  namesTotal: NamesTotal = byMappedCells,
): CheckedRows {
  const rows: TrialBalanceRow[] = []
  const problems: TrialBalanceProblem[] = []
  let totals = 0
  for (const m of mapped) {
    if (!m.cells.code && namesTotal(m)) {
      totals += 1
      continue
    }
    const out = toTrialBalanceRow(m)
    if (out.problem) {
      problems.push(out.problem)
      continue
    }
    const parsed = parseTrialBalanceRow(out.row)
    // Only clean rows go on to the server's check, so a problem is never listed twice.
    if (parsed.ok) {
      rows.push(out.row)
      continue
    }
    // From one signed Amount column, the debit or credit it became is that column's problem.
    for (const p of parsed.problems) {
      const side = p.field === 'debit' || p.field === 'credit'
      problems.push(out.fromAmount && side ? { ...p, field: 'amount' } : p)
    }
  }
  return { rows, problems, totals }
}

/** The draft's rows checked, a Total named in any column (mapped or not) leaving the row out. */
export function checkDraft(d: ImportDraft<TbField>): CheckedRows {
  const raw = rowsOf(d)
  return checkRows(stagedRows(TB_FIELDS, d), (m) =>
    (raw[m.rowNumber - 1] ?? []).some((cell) => TOTAL.test(cell)),
  )
}
