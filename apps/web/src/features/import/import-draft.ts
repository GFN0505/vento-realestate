import { fieldOf, findHeadingRow, type Match } from './heading-row'
import { type ImportFields, type ImportMapping, lockedFields } from './import-fields'
import { type FileColumn, fileColumns, mappedRows, suggestMapping } from './mapping'
import type { ReadFile } from './read-file'

/*
 * What the Upload and Map steps hold in memory (decision 0033: the file is read here and never
 * kept): the read file, the sheet, the heading row and the column mapping. Once the job is
 * started, the address holds the job instead.
 */

export type ImportDraft<F extends string = string> = {
  file: ReadFile
  /** Index into file.sheets. */
  sheet: number
  /** 1-based. */
  headingRow: number
  mapping: ImportMapping<F>
}

/** How the kind names a heading's field: its own matcher or its synonyms, never a locked field. */
function matchFor<F extends string>(fields: ImportFields<F>): Match {
  const locked = lockedFields(fields)
  if (fields.suggest) {
    const suggest = fields.suggest
    return (heading) => {
      const field = suggest(heading)
      return field && !locked.has(field) ? field : null
    }
  }
  const synonyms = Object.fromEntries(
    Object.entries<readonly string[]>(fields.synonyms).filter(([f]) => !locked.has(f as F)),
  )
  return (heading) => fieldOf(heading, synonyms)
}

export const rowsOf = (d: ImportDraft) => d.file.sheets[d.sheet]?.rows ?? []
export const sheetName = (d: ImportDraft) => d.file.sheets[d.sheet]?.name ?? ''
export const columnsOf = (d: ImportDraft): FileColumn[] => fileColumns(rowsOf(d), d.headingRow)

/** A new heading row (kept within the sheet) matches the columns again. */
export function withHeadingRow<F extends string>(
  fields: ImportFields<F>,
  d: ImportDraft<F>,
  wanted: number,
): ImportDraft<F> {
  const last = Math.max(1, rowsOf(d).length)
  const headingRow = Math.min(Math.max(1, Math.trunc(wanted) || 1), last)
  const columns = fileColumns(rowsOf(d), headingRow)
  // The suggestion's keys come from the kind's own synonyms, so they're its fields.
  const mapping = suggestMapping(columns, matchFor(fields)) as ImportMapping<F>
  return { ...d, headingRow, mapping }
}

export function draftFor<F extends string>(
  fields: ImportFields<F>,
  file: ReadFile,
  sheet = fields.likelySheet?.(file) ?? 0,
): ImportDraft<F> {
  const rows = file.sheets[sheet]?.rows ?? []
  const headingRow = findHeadingRow(rows, matchFor(fields))
  return withHeadingRow(fields, { file, sheet, headingRow, mapping: {} }, headingRow)
}

/** Rows under the heading row with something mapped in them: what the job will stage. */
export function stagedRows<F extends string>(fields: ImportFields<F>, d: ImportDraft<F>) {
  return mappedRows(rowsOf(d), d.headingRow, d.mapping as Record<string, string>, fields.limits)
}

/** Rows under the heading row with any text at all (the row limit counts these). */
export const bodyRowCount = (d: ImportDraft) =>
  rowsOf(d)
    .slice(d.headingRow)
    .filter((r) => r.some((c) => c.trim() !== '')).length
