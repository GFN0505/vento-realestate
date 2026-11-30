import { type Beacon, closeRing } from './boundary'

// Paste from Excel (slice 3): the beacon table as copied from a spreadsheet or the survey plan's
// file. Excel copies tab-separated text; CSV and semicolon-separated text work too. A header row
// is recognised by its words, so northing-first tables and extra columns (side, bearing) read
// right. Every row's problem is reported with its row number, as the person sees it.

export type PastedBeacons = {
  beacons: Beacon[]
  /** "Row 3: the northing isn't a number." One per row at most. */
  errors: string[]
}

type Column = 'label' | 'easting' | 'northing'
type Layout = Partial<Record<Column, number>>

const LABEL_WORDS = ['beacon', 'point', 'pillar', 'id', 'station', 'stn', 'name', 'no', 'number']
const EASTING_WORDS = ['easting', 'eastings', 'east', 'e', 'x']
const NORTHING_WORDS = ['northing', 'northings', 'north', 'n', 'y']

/** "Easting (m)" → "easting". */
function headerWord(cell: string): string {
  return (
    cell
      .toLowerCase()
      .replace(/\(.*?\)/g, ' ')
      .replace(/[^a-z ]/g, ' ')
      .trim()
      .split(/\s+/)[0] ?? ''
  )
}

function delimiterOf(lines: readonly string[]): string | RegExp {
  if (lines.some((l) => l.includes('\t'))) return '\t'
  if (lines.some((l) => l.includes(';'))) return ';'
  if (lines.some((l) => l.includes(','))) return ','
  return /\s+/
}

/** One line's cells; quotes ("541,208.42") keep a delimiter inside a cell. */
function cellsOf(line: string, delimiter: string | RegExp): string[] {
  if (typeof delimiter !== 'string') return line.trim().split(delimiter)
  const cells: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') {
        cell += '"'
        i++
      } else quoted = !quoted
    } else if (ch === delimiter && !quoted) {
      cells.push(cell)
      cell = ''
    } else cell += ch
  }
  cells.push(cell)
  return cells.map((c) => c.trim())
}

/** Thousands separators and (non-breaking) spaces out: "541,208.42" → "541208.42". */
function numberText(cell: string): string {
  return cell.replace(/[\s  ,]/g, '')
}

const NUMBER = /^\d+(\.\d+)?$/

function headerLayout(cells: readonly string[]): Layout | null {
  const layout: Layout = {}
  cells.forEach((cell, i) => {
    const word = headerWord(cell)
    if (layout.easting === undefined && EASTING_WORDS.includes(word)) layout.easting = i
    else if (layout.northing === undefined && NORTHING_WORDS.includes(word)) layout.northing = i
    else if (layout.label === undefined && LABEL_WORDS.includes(word)) layout.label = i
  })
  return layout.easting !== undefined && layout.northing !== undefined ? layout : null
}

/** Without a header: easting and northing, or label, easting, northing (more columns ignored). */
function positionalLayout(cells: readonly string[]): Layout {
  return cells.length <= 2 ? { easting: 0, northing: 1 } : { label: 0, easting: 1, northing: 2 }
}

function coordinate(cells: readonly string[], index: number | undefined, word: string) {
  const raw = index === undefined ? '' : (cells[index] ?? '')
  if (raw.trim() === '') return { problem: `the ${word} is missing` }
  const text = numberText(raw)
  if (!NUMBER.test(text)) return { problem: `the ${word} isn't a number` }
  const [, fraction = ''] = text.split('.')
  if (fraction.length > 3) return { problem: `the ${word} has more than 3 decimal places` }
  // "0541208.42" → "541208.42", as zod and the database store it.
  return { value: text.replace(/^0+(?=\d)/, '') }
}

/** The beacons in pasted text, closing repeat dropped, with each bad row's problem. */
export function parsePastedBeacons(text: string): PastedBeacons {
  const lines = text
    .split(/\r\n|\n|\r/)
    .map((line, i) => ({ line, row: i + 1 }))
    .filter(({ line }) => line.trim() !== '')
  if (lines.length === 0) return { beacons: [], errors: [] }
  const delimiter = delimiterOf(lines.map((l) => l.line))
  const rows = lines.map(({ line, row }) => ({ cells: cellsOf(line, delimiter), row }))
  const first = rows[0]
  const header = first ? headerLayout(first.cells) : null
  const data = header ? rows.slice(1) : rows
  const beacons: Beacon[] = []
  const errors: string[] = []
  for (const { cells, row } of data) {
    // One number (or none) on a row without a header: say what a beacon needs, not which column
    // a guess put it in.
    const numbers = cells.filter((c) => NUMBER.test(numberText(c))).length
    if (!header && numbers < 2) {
      errors.push(`Row ${row}: add an easting and a northing.`)
      continue
    }
    const layout = header ?? positionalLayout(cells)
    const easting = coordinate(cells, layout.easting, 'easting')
    const northing = coordinate(cells, layout.northing, 'northing')
    const problem = easting.problem ?? northing.problem
    if (problem || !easting.value || !northing.value) {
      errors.push(`Row ${row}: ${problem}.`)
      continue
    }
    const label = layout.label === undefined ? '' : (cells[layout.label] ?? '').trim()
    beacons.push({
      label: label === '' ? null : label,
      easting: easting.value,
      northing: northing.value,
    })
  }
  return { beacons: closeRing(beacons), errors }
}
