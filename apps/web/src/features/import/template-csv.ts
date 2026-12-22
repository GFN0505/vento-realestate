import { CSV_BOM, csvCellMinimal } from '@vento/shared'

/**
 * Headings and example rows as a .csv the person downloads, made in the browser. Cells use the
 * shared formula-safe rule (security S6): quoted on a comma, quote or line break, and a cell a
 * spreadsheet would run as a formula opens as text.
 */
export function templateCsv(rows: readonly (readonly string[])[]): string {
  return `${rows.map((r) => r.map(csvCellMinimal).join(',')).join('\r\n')}\r\n`
}

export function downloadText(name: string, text: string, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([CSV_BOM, text], { type }))
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
