import { describe, expect, it } from 'vitest'
import { bodyRowCount, draftFor, stagedRows, withHeadingRow } from './import-draft'
import { templateRows } from './import-fields'
import { testFields as fields, groupedFields, testFile } from './import-fields.fixture'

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

  it("uses the kind's own matcher instead of the prefix match when it has one", () => {
    const d = draftFor(groupedFields, testFile([['Name', 'Quantity (bags)', 'Paid']]))
    expect(d.mapping).toEqual({ name: 'A' })
    expect(draftFor(fields, testFile([['Name', 'Qty (bags)']])).mapping).toEqual({
      name: 'A',
      quantity: 'B',
    })
  })

  it('never suggests a locked field, and leaves it out of the template', () => {
    const d = draftFor(groupedFields, testFile([['Name', 'Quantity', 'Paid']]))
    expect(d.mapping).toEqual({ name: 'A', quantity: 'B' })
    expect(templateRows(groupedFields)).toEqual([
      ['Name', 'Quantity'],
      ['Cement', '2'],
    ])
  })
})
