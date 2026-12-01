// CSV cells that open safely in a spreadsheet (OWASP CSV injection): a cell that starts like a
// formula (= + - @, a tab or a carriage return) gets a leading apostrophe, so a value such as
// "=HYPERLINK(…)" opens as text. Shared by the audit log's export and the import templates.

const FORMULA_START = /^[=+\-@\t\r]/

/** The text with a leading apostrophe when a spreadsheet would read it as a formula. */
export function formulaSafe(text: string): string {
  return FORMULA_START.test(text) ? `'${text}` : text
}

/** Always quoted (the audit log's export). */
export function csvCell(value: string | null): string {
  return `"${formulaSafe(value ?? '').replaceAll('"', '""')}"`
}

/** Quoted only when it must be: a comma, a quote or a line break (templates people open). */
export function csvCellMinimal(value: string | null): string {
  const safe = formulaSafe(value ?? '')
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

export function csvLine(cells: readonly (string | null)[]): string {
  return cells.map(csvCell).join(',')
}

/** A byte-order mark, so Excel reads the file as UTF-8 (₦, names with accents). */
export const CSV_BOM = '﻿'

export function toCsv(
  header: readonly string[],
  rows: readonly (readonly (string | null)[])[],
): string {
  return `${CSV_BOM}${[header, ...rows].map(csvLine).join('\r\n')}\r\n`
}
