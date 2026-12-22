import { type Match, matcher, type Synonyms } from './heading-row'

/** 0 → "A", 25 → "Z", 26 → "AA": a spreadsheet's column letters. */
export function columnLetter(index: number): string {
  let n = index + 1
  let out = ''
  while (n > 0) {
    const r = (n - 1) % 26
    out = String.fromCharCode(65 + r) + out
    n = Math.floor((n - 1) / 26)
  }
  return out
}

export type FileColumn = { letter: string; heading: string; sample: string }

/** The heading row's columns with the first value under each, empty columns left out. */
export function fileColumns(
  rows: readonly (readonly string[])[],
  headingRow: number,
): FileColumn[] {
  const headings = rows[headingRow - 1] ?? []
  const body = rows.slice(headingRow)
  const width = Math.max(headings.length, ...body.slice(0, 50).map((r) => r.length))
  const out: FileColumn[] = []
  for (let i = 0; i < width; i += 1) {
    const heading = (headings[i] ?? '').trim()
    const sample = body.find((r) => (r[i] ?? '').trim() !== '')?.[i]?.trim() ?? ''
    if (heading || sample) out.push({ letter: columnLetter(i), heading, sample })
  }
  return out
}

/** field → column letter, from the headings' words; each column used once, first match wins. */
export function suggestMapping(columns: readonly FileColumn[], synonyms: Synonyms | Match) {
  const match = matcher(synonyms)
  const mapping: Record<string, string> = {}
  for (const c of columns) {
    const field = match(c.heading)
    if (field && !mapping[field]) mapping[field] = c.letter
  }
  return mapping
}

export type MappedRow = { rowNumber: number; cells: Record<string, string> }

/**
 * The rows under the heading row as the server takes them: the file's own row number and only the
 * mapped cells, cut to each field's limit (the server checks every value again). Blank rows go.
 */
export function mappedRows(
  rows: readonly (readonly string[])[],
  headingRow: number,
  mapping: Record<string, string>,
  limits: Record<string, number>,
): MappedRow[] {
  const index = (letter: string) =>
    [...letter].reduce((n, ch) => n * 26 + (ch.charCodeAt(0) - 64), 0) - 1
  const fields = Object.entries(mapping).filter(([, letter]) => letter)
  const out: MappedRow[] = []
  rows.slice(headingRow).forEach((row, i) => {
    const cells: Record<string, string> = {}
    for (const [field, letter] of fields) {
      const text = (row[index(letter)] ?? '').trim()
      if (text) cells[field] = text.slice(0, limits[field] ?? 500)
    }
    if (Object.keys(cells).length > 0) out.push({ rowNumber: headingRow + i + 1, cells })
  })
  return out
}
