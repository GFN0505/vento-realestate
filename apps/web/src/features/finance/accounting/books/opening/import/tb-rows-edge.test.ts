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

/** A signed-Amount file with the given data rows (code, amount). */
function readSigned(...data: [string, string][]) {
  const d = draftFor(TB_FIELDS, file([['Code', 'Amount'], ...data.map(([c, a]) => [c, a])]))
  return checkRows(stagedRows(TB_FIELDS, d))
}

describe('a trial balance row with amounts but no account code', () => {
  // A real line someone forgot the code on must never vanish from the import.
  it('is reported with its row and the code field, not dropped as a totals line', () => {
    const d = draftFor(
      TB_FIELDS,
      file([
        ['Code', 'Debit', 'Credit'],
        ['1240', '2,000,000.00', ''],
        ['', '750,000.00', ''],
      ]),
    )
    const checked = checkRows(stagedRows(TB_FIELDS, d))
    expect(checked.problems).toEqual([
      { row: 3, field: 'code', message: 'Enter an account code, like 6150' },
    ])
  })

  it('reports it when the row also names a project, since that is not a totals line', () => {
    const d = draftFor(
      TB_FIELDS,
      file([
        ['Code', 'Project', 'Debit', 'Credit'],
        ['', 'Lekki Pearl', '750,000.00', ''],
      ]),
    )
    const checked = checkRows(stagedRows(TB_FIELDS, d))
    expect(checked.totals).toBe(0)
    expect(checked.problems.map((p) => [p.row, p.field])).toEqual([[2, 'code']])
  })

  it('still leaves a row named Total out, with or without amounts in its cells', () => {
    const d = draftFor(
      TB_FIELDS,
      file([
        ['Code', 'Debit', 'Credit', 'Narration'],
        ['', '5.00', '5.00', 'Grand total'],
      ]),
    )
    const checked = checkRows(stagedRows(TB_FIELDS, d))
    expect(checked.totals).toBe(1)
    expect(checked.problems).toEqual([])
  })
})

describe('a signed Amount column with a Dr / Cr suffix', () => {
  it.each(['1,000.00 CR', '1,000.00 cr', '1,000.00CR', '1,000.00cr'])(
    'reads "%s" as a credit of 1,000.00',
    (cell) => {
      const out = readSigned(['3100', cell])
      expect(out.problems).toEqual([])
      expect(out.rows).toEqual([{ row: 2, code: '3100', credit: '1,000.00' }])
    },
  )

  it.each(['1,000.00 DR', '1,000.00 dr', '1,000.00DR'])('reads "%s" as a debit', (cell) => {
    const out = readSigned(['1240', cell])
    expect(out.problems).toEqual([])
    expect(out.rows).toEqual([{ row: 2, code: '1240', debit: '1,000.00' }])
  })

  // The way most accounting packages print it.
  it('reads "1,000.00 Cr" (title case) as a credit of 1,000.00', () => {
    const out = readSigned(['3100', '1,000.00 Cr'])
    expect(out.problems).toEqual([])
    expect(out.rows).toEqual([{ row: 2, code: '3100', credit: '1,000.00' }])
  })

  it('reads "1,000.00 Dr" (title case) as a debit of 1,000.00', () => {
    const out = readSigned(['1240', '1,000.00 Dr'])
    expect(out.problems).toEqual([])
    expect(out.rows).toEqual([{ row: 2, code: '1240', debit: '1,000.00' }])
  })

  it("names a signed Amount column's problem as the amount's", () => {
    const out = readSigned(['1240', 'abc'])
    expect(out.problems.map((p) => p.field)).toEqual(['amount'])
  })

  it('reads a bracketed, minus-signed and plain amount on the same file', () => {
    const out = readSigned(['1240', '10.00'], ['3100', '(10.00)'], ['2110', '−10.00'])
    expect(out.rows.map((r) => [r.debit ?? null, r.credit ?? null])).toEqual([
      ['10.00', null],
      [null, '10.00'],
      [null, '10.00'],
    ])
  })
})
