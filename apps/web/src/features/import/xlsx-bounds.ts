import { unzipSync } from 'fflate'
import {
  MAX_READ_CELLS,
  MAX_READ_COLUMNS,
  MAX_READ_ROWS,
  MAX_XML_BYTES,
  TooLarge,
  tooBigText,
  tooManyColumnsText,
  tooManyRowsText,
} from './limits'

/*
 * Before read-excel-file sees an .xlsx (security S1): the zip's directory is read without
 * unpacking anything, and a file whose XML would unzip past the budget is refused; then each
 * worksheet is unzipped (now bounded) and scanned for its last row and furthest column, so a
 * single cell at XFD1048576 can't make the reader build a million-row sheet.
 */

const XML = /\.(xml|rels)$/i
const SHEET = /^xl\/worksheets\/[^/]+\.xml$/i

/** "XFD" → 16384: a column's number. */
function columnNumber(letters: string): number {
  let n = 0
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n
}

/** The XML entries' declared sizes, without unzipping. Throws TooLarge past the budget. */
export function checkDirectory(bytes: Uint8Array): string[] {
  const sheets: string[] = []
  let total = 0
  unzipSync(bytes, {
    filter: (file) => {
      if (!XML.test(file.name)) return false
      total += file.originalSize
      if (file.originalSize > MAX_XML_BYTES || total > MAX_XML_BYTES) throw new TooLarge(tooBigText)
      if (SHEET.test(file.name)) sheets.push(file.name)
      return false
    },
  })
  return sheets
}

/** A worksheet's last row and furthest column, from its cell references. */
export function sheetExtent(xml: string): { rows: number; columns: number } {
  let rows = 0
  let columns = 0
  let unnumbered = 0
  for (const m of xml.matchAll(/<row\b([^>]*)>/g)) {
    const r = /\br="(\d+)"/.exec(m[1] ?? '')
    if (r) rows = Math.max(rows, Number(r[1]))
    else unnumbered += 1
  }
  for (const m of xml.matchAll(/<c\b[^>]*\br="([A-Z]{1,3})(\d+)"/g)) {
    columns = Math.max(columns, columnNumber(m[1] ?? ''))
    rows = Math.max(rows, Number(m[2]))
  }
  return { rows: Math.max(rows, unnumbered), columns }
}

/** Refuses a sheet past the rows, columns or cells the reader will hold. */
export function checkExtent({ rows, columns }: { rows: number; columns: number }): void {
  if (rows > MAX_READ_ROWS) throw new TooLarge(tooManyRowsText(rows))
  if (columns > MAX_READ_COLUMNS) throw new TooLarge(tooManyColumnsText(columns))
  if (rows * columns > MAX_READ_CELLS) throw new TooLarge(tooBigText)
}

/** Every check S1 asks for, before the real reader runs. */
export function checkXlsx(bytes: Uint8Array): void {
  const sheets = checkDirectory(bytes)
  for (const name of sheets) {
    const entry = unzipSync(bytes, { filter: (f) => f.name === name })[name]
    if (entry) checkExtent(sheetExtent(new TextDecoder().decode(entry)))
  }
}
