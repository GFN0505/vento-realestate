import { describe, expect, it } from 'vitest'
import { makeXlsx } from '../../../e2e/support/make-xlsx'
import { TooLarge } from './limits'
import { parseFile } from './parse-file'

/** In this realm (under jsdom a Node Buffer's ArrayBuffer fails instanceof). */
const buffer = (b: Buffer) => new Uint8Array(b).buffer as ArrayBuffer

describe('reading a file in the worker', () => {
  it('reads text, numbers as Excel shows them, dates, formulas’ cached values, and errors as blank', async () => {
    const file = makeXlsx([
      {
        name: 'Bill of quantities',
        rows: [
          ['Description', 'Qty', 'Rate', 'Date', 'Amount', 'Check'],
          [
            'Cement',
            1575,
            { v: 8600, style: 'money' },
            { v: 46351, style: 'date' },
            { f: 'B2*C2', v: 13545000 },
            { error: '#DIV/0!' },
          ],
        ],
      },
    ])
    const [sheet] = await parseFile('xlsx', buffer(file))
    expect(sheet?.name).toBe('Bill of quantities')
    // An error cell (#DIV/0!) reads as blank: the server then says what's missing in that row.
    expect(sheet?.rows[1]).toEqual(['Cement', '1575', '8600', '2026-11-25', '13545000', ''])
  })

  it('reads a date in a 1904 workbook from its own epoch', async () => {
    const file = makeXlsx([{ name: 'S', rows: [['Date'], [{ v: 44889, style: 'date' }]] }], {
      date1904: true,
    })
    const [sheet] = await parseFile('xlsx', buffer(file))
    expect(sheet?.rows[1]).toEqual(['2026-11-25'])
  })

  it('refuses a CSV of a million newlines, or a 10,000-comma row, at once', async () => {
    const started = Date.now()
    await expect(parseFile('csv', buffer(Buffer.from('\n'.repeat(1_000_000))))).rejects.toThrow(
      TooLarge,
    )
    await expect(parseFile('csv', buffer(Buffer.from(','.repeat(10_000))))).rejects.toThrow(
      'This sheet has 201 columns.',
    )
    expect(Date.now() - started).toBeLessThan(1000)
  })

  it('refuses something that is not a spreadsheet', async () => {
    await expect(parseFile('xlsx', buffer(Buffer.from('%PDF-1.4')))).rejects.toThrow()
  })
})
