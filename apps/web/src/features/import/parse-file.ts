import readExcelFile from 'read-excel-file/browser'
import { cellText } from './cell-text'
import { decodeCsv, parseCsv } from './csv'
import { MAX_READ_CELLS, TooLarge, tooBigText } from './limits'
import { checkXlsx } from './xlsx-bounds'

/*
 * A spreadsheet's sheets as the text the person saw, with every bound checked (security S1, S2):
 * an .xlsx's zip and worksheets are sized up before read-excel-file (MIT, its `/browser` entry)
 * builds anything, a .csv is bounded while it's read, and no sheet past the cell budget is
 * handed back. Runs in the import worker; kept apart from it so tests can call it.
 */

export type ParsedSheet = { name: string; rows: string[][] }

function checkCells(sheets: readonly ParsedSheet[]): void {
  for (const s of sheets) {
    const width = s.rows.reduce((w, r) => Math.max(w, r.length), 0)
    if (s.rows.length * width > MAX_READ_CELLS) throw new TooLarge(tooBigText)
  }
}

export async function parseFile(kind: 'xlsx' | 'csv', buffer: ArrayBuffer): Promise<ParsedSheet[]> {
  if (kind === 'csv') {
    const sheets = [{ name: '', rows: parseCsv(decodeCsv(buffer)) }]
    checkCells(sheets)
    return sheets
  }
  checkXlsx(new Uint8Array(buffer))
  const read = await readExcelFile(buffer)
  const sheets = read.map((s) => ({ name: s.sheet, rows: s.data.map((row) => row.map(cellText)) }))
  checkCells(sheets)
  return sheets
}
