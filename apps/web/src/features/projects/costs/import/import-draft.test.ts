import { describe, expect, it } from 'vitest'
import { draftFor, withHeadingRow } from './import-draft'

const sheet = (name: string, rows: number) => ({
  name,
  rows: Array.from({ length: rows }, (_, i) => [`Description ${i}`, 'Qty']),
})
const file = (...sheets: ReturnType<typeof sheet>[]) => ({
  fileName: 'qs.xlsx',
  fileBytes: 10,
  fileSha256: 'a'.repeat(64),
  sheets,
})

describe('the import draft', () => {
  it('starts on the largest bill sheet, not the cover or the summary of bills', () => {
    const d = draftFor(
      file(
        sheet('Cover', 3),
        sheet('Summary of bills', 40),
        sheet('Bill 1', 5),
        sheet('Bill 2', 30),
      ),
    )
    expect(d.sheet).toBe(3)
  })

  it('keeps a heading row inside the sheet', () => {
    const d = draftFor(file(sheet('Bill', 4)))
    expect(withHeadingRow(d, 99).headingRow).toBe(4)
    expect(withHeadingRow(d, 0).headingRow).toBe(1)
  })
})
