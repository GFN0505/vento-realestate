import {
  MAX_READ_COLUMNS,
  MAX_READ_ROWS,
  overRowsText,
  TooLarge,
  tooManyColumnsText,
} from './limits'

/*
 * A small RFC 4180 reader for .csv imports (decision 0033): quoted fields with commas, doubled
 * quotes and line breaks, CRLF or LF, a UTF-8 byte-order mark. Text is decoded as UTF-8, and a
 * file that isn't valid UTF-8 (Excel's "CSV" on Windows) as Windows-1252, so "₦" and "é" survive.
 */

/** The bytes as text: UTF-8 when valid, else Windows-1252. The BOM goes. */
export function decodeCsv(bytes: ArrayBuffer | Uint8Array): string {
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    text = new TextDecoder('windows-1252').decode(bytes)
  }
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

/**
 * Rows of cells. A trailing newline doesn't make an empty last row. Bounded while reading
 * (security S2): past `maxRows` rows or `maxColumns` cells in a row it stops with TooLarge, so a
 * file of a million newlines or one row of ten thousand commas is refused at once.
 */
export function parseCsv(
  text: string,
  { maxRows = MAX_READ_ROWS, maxColumns = MAX_READ_COLUMNS } = {},
): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  let i = 0
  const endCell = () => {
    row.push(cell)
    cell = ''
    if (row.length > maxColumns) throw new TooLarge(tooManyColumnsText(row.length))
  }
  const endRow = () => {
    endCell()
    rows.push(row)
    row = []
    if (rows.length > maxRows) throw new TooLarge(overRowsText)
  }
  while (i < text.length) {
    const ch = text.charAt(i)
    if (quoted) {
      if (ch === '"') {
        if (text.charAt(i + 1) === '"') {
          cell += '"'
          i += 2
          continue
        }
        quoted = false
      } else cell += ch
      i += 1
      continue
    }
    if (ch === '"' && cell === '') quoted = true
    else if (ch === ',') endCell()
    else if (ch === '\n') endRow()
    else if (ch === '\r') {
      if (text.charAt(i + 1) === '\n') i += 1
      endRow()
    } else cell += ch
    i += 1
  }
  if (cell !== '' || row.length > 0) endRow()
  return rows
}
