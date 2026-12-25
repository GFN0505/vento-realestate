import { describe, expect, it } from 'vitest'
import { draftFor, stagedRows } from '@/features/import/import-draft'
import { TB_FIELDS } from './tb-fields'
import { checkRows } from './tb-rows'

const file = (rows: string[][]) => ({
  fileName: 'tb.csv',
  fileBytes: 100,
  fileSha256: 'x',
  sheets: [{ name: '', rows }],
})

describe('trial balance import', () => {
  it('finds the heading row and maps code, project, debit and credit by their words, not the name', () => {
    const d = draftFor(
      TB_FIELDS,
      file([
        ['Victoria Gardens Dev. Ltd', '', '', ''],
        ['Trial balance at 30 November 2026', '', '', ''],
        ['Account code', 'Account name', 'Project', 'Debit', 'Credit'],
        ['1240', 'Prepayments', '', '2,000,000.00', ''],
      ]),
    )
    expect(d.headingRow).toBe(3)
    expect(d.mapping).toEqual({ code: 'A', project: 'C', debit: 'D', credit: 'E' })
    expect(TB_FIELDS.mappingProblem(d.mapping)).toBeNull()
  })

  it('needs a code and an amount column', () => {
    expect(TB_FIELDS.mappingProblem({ debit: 'B' })).toBe('Map a column to Account code.')
    expect(TB_FIELDS.mappingProblem({ code: 'A' })).toBe(
      'Map a column to Debit and Credit, or to Amount.',
    )
  })

  it('reads a signed amount as a debit or a credit, and leaves the totals line out', () => {
    const d = draftFor(
      TB_FIELDS,
      file([
        ['Code', 'Amount', 'Narration'],
        ['1240', '2,000,000.00', 'Insurance'],
        ['3100', '(1,500,000.00)', ''],
        ['2110', '-500000', 'Accrued audit fee'],
        ['', '0.00', 'Total'],
      ]),
    )
    const checked = checkRows(stagedRows(TB_FIELDS, d))
    expect(checked.problems).toEqual([])
    expect(checked.totals).toBe(1)
    expect(checked.rows).toEqual([
      { row: 2, code: '1240', debit: '2,000,000.00', memo: 'Insurance' },
      { row: 3, code: '3100', credit: '1,500,000.00' },
      { row: 4, code: '2110', credit: '500000', memo: 'Accrued audit fee' },
    ])
  })

  it('names the row and field of every problem, as the server would', () => {
    const d = draftFor(
      TB_FIELDS,
      file([
        ['Code', 'Debit', 'Credit'],
        ['12x', '100', ''],
        ['1240', '100', '50'],
      ]),
    )
    const { problems } = checkRows(stagedRows(TB_FIELDS, d))
    expect(problems).toEqual([
      { row: 2, field: 'code', message: 'Enter an account code, like 6150' },
      { row: 3, field: 'credit', message: 'Enter a debit or a credit, not both' },
    ])
  })
})
