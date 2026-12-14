import type { ReadFile } from './read-file'

export type ImportMapping<F extends string> = Partial<Record<F, string>>

/**
 * What an import kind's steps need to know about its fields (sales slice 5 §6): their order and
 * labels for Map columns, the heading words that match them, each cell's length limit, the
 * mapping rule, the row limit and the template the Upload step offers.
 */
export type ImportFields<F extends string> = {
  order: readonly F[]
  labels: Readonly<Record<F, string>>
  synonyms: Readonly<Record<F, readonly string[]>>
  limits: Readonly<Record<F, number>>
  /** Rows under the heading row with any text, at most. */
  maxRows: number
  /** Why the mapping can't be checked yet ("Map a column to Description."), or null. */
  mappingProblem: (mapping: ImportMapping<F>) => string | null
  /** The sheet to start on when the file has several; the first by default. */
  likelySheet?: (file: ReadFile) => number
  /** The template's example rows (under the field labels) and its file name. */
  template: { fileName: string; rows: readonly (readonly string[])[] }
}
