import { BOQ_CELL_LIMITS, BOQ_FIELD_SYNONYMS, type BoqMapping } from '@vento/shared'
import { findHeadingRow } from '@/features/import/heading-row'
import { type FileColumn, fileColumns, mappedRows, suggestMapping } from '@/features/import/mapping'
import type { ReadFile } from '@/features/import/read-file'

/*
 * What the Upload and Map steps hold in memory (decision 0033: the file is read here and never
 * kept): the read file, the sheet, the heading row and the column mapping. Once the job is
 * started, the address holds the job instead.
 */

export type Draft = {
  file: ReadFile
  /** Index into file.sheets. */
  sheet: number
  /** 1-based. */
  headingRow: number
  mapping: BoqMapping
}

/**
 * A QS file often has a cover sheet and a summary: start on the largest sheet whose name says
 * bill or quantities (not "Summary of bills"), else the largest sheet.
 */
function likelySheet(file: ReadFile): number {
  const size = (i: number) => file.sheets[i]?.rows.length ?? 0
  const all = file.sheets.map((_, i) => i)
  const named = all.filter((i) => {
    const name = file.sheets[i]?.name ?? ''
    return /bill|boq|quantit/i.test(name) && !/summary|collection|cover/i.test(name)
  })
  const pool = named.length > 0 ? named : all
  return pool.reduce((best, i) => (size(i) > size(best) ? i : best), pool[0] ?? 0)
}

export function draftFor(file: ReadFile, sheet = likelySheet(file)): Draft {
  const rows = file.sheets[sheet]?.rows ?? []
  const headingRow = findHeadingRow(rows, BOQ_FIELD_SYNONYMS)
  return withHeadingRow({ file, sheet, headingRow, mapping: {} }, headingRow)
}

/** A new heading row (kept within the sheet) matches the columns again. */
export function withHeadingRow(d: Draft, wanted: number): Draft {
  const last = Math.max(1, rowsOf(d).length)
  const headingRow = Math.min(Math.max(1, Math.trunc(wanted) || 1), last)
  const columns = fileColumns(rowsOf(d), headingRow)
  return { ...d, headingRow, mapping: suggestMapping(columns, BOQ_FIELD_SYNONYMS) }
}

export const rowsOf = (d: Draft) => d.file.sheets[d.sheet]?.rows ?? []
export const sheetName = (d: Draft) => d.file.sheets[d.sheet]?.name ?? ''
export const columnsOf = (d: Draft): FileColumn[] => fileColumns(rowsOf(d), d.headingRow)

/** Rows under the heading row with something in them: what the job will stage. */
export function stagedRows(d: Draft) {
  return mappedRows(rowsOf(d), d.headingRow, d.mapping, BOQ_CELL_LIMITS)
}

/** Rows under the heading row with any text at all (the 5,000 limit counts these). */
export const bodyRowCount = (d: Draft) =>
  rowsOf(d)
    .slice(d.headingRow)
    .filter((r) => r.some((c) => c.trim() !== '')).length
