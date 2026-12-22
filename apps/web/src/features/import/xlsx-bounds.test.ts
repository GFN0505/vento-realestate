import { strToU8 as encode, unzipSync, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { makeXlsx } from '../../../e2e/support/make-xlsx'
import { TooLarge } from './limits'
import { checkXlsx, sheetExtent } from './xlsx-bounds'

const strToU8 = (text: string) => new Uint8Array(encode(text))
const bytes = (b: Buffer) => new Uint8Array(b.buffer, b.byteOffset, b.byteLength)

/** A zip whose one XML entry declares `size` bytes unpacked, in its central directory. */
function declaring(size: number): Uint8Array {
  const zip = zipSync({ 'xl/worksheets/sheet1.xml': strToU8('<worksheet/>') })
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  for (let i = 0; i < zip.length - 4; i += 1) {
    if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, size, true)
    if (view.getUint32(i, true) === 0x04034b50) view.setUint32(i + 22, size, true)
  }
  return zip
}

describe('the .xlsx bounds', () => {
  it('takes an ordinary bill', () => {
    const file = makeXlsx([
      {
        name: 'Bill',
        rows: [
          ['Description', 'Qty'],
          ['Cement', 10],
        ],
      },
    ])
    expect(() => checkXlsx(bytes(file))).not.toThrow()
  })

  it('refuses one cell at XFD1048576 before anything builds a million-row sheet', () => {
    const file = makeXlsx([{ name: 'Bill', rows: [['Description']] }])
    const zip = bytes(file)
    // The same workbook, with the sheet's single cell moved to the last address Excel has.
    const far = zipSync({
      ...unzipSync(zip),
      'xl/worksheets/sheet1.xml': strToU8(
        '<worksheet><sheetData><row r="1048576"><c r="XFD1048576" t="s"><v>0</v></c></row></sheetData></worksheet>',
      ),
    })
    expect(() => checkXlsx(far)).toThrow(TooLarge)
    expect(() => checkXlsx(far)).toThrow(
      'This file has 1,048,576 rows. Import up to 5,000 at a time.',
    )
  })

  it('refuses an entry that declares 2 GB unpacked, without unpacking it', () => {
    expect(() => checkXlsx(declaring(2_000_000_000))).toThrow(TooLarge)
  })

  it('reads a sheet’s extent from its row and cell references', () => {
    expect(sheetExtent('<row r="3"><c r="B3"/></row><row r="7"><c r="AB7"/></row>')).toEqual({
      rows: 7,
      columns: 28,
    })
    expect(sheetExtent('<row><c/></row><row><c/></row>')).toEqual({ rows: 2, columns: 0 })
  })
})
