import { describe, expect, it } from 'vitest'
import { bodyRowCount, draftFor, stagedRows, withHeadingRow } from './import-draft'
import { testFields as fields, testFile } from './import-fields.fixture'

const rows = [
  ['Our company', ''],
  ['Description', 'Qty'],
  ['Cement', '2'],
  ['', ''],
  ['Sand', ''],
]

describe('the shared import draft', () => {
  it("finds the heading row and matches the kind's columns", () => {
    const d = draftFor(fields, testFile(rows))
    expect(d.headingRow).toBe(2)
    expect(d.mapping).toEqual({ name: 'A', quantity: 'B' })
  })

  it('keeps a heading row inside the sheet', () => {
    const d = draftFor(fields, testFile(rows))
    expect(withHeadingRow(fields, d, 99).headingRow).toBe(5)
    expect(withHeadingRow(fields, d, 0).headingRow).toBe(1)
  })

  it('stages only rows with something mapped, numbered as in the file', () => {
    const d = draftFor(fields, testFile(rows))
    expect(bodyRowCount(d)).toBe(2)
    expect(stagedRows(fields, d).map((r) => r.rowNumber)).toEqual([3, 5])
  })
})
