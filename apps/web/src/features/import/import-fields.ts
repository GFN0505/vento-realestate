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
  /**
   * The kind's own heading matcher, used instead of the synonyms' prefix match (the sales
   * register matches exact synonyms only). Locked fields are never suggested.
   */
  suggest?: (heading: string) => F | null
  /**
   * Map columns' field groups, in order (Unit · Buyer · Sale · Paid to date). A `locked` group
   * says why it can't be mapped; its fields are never suggested or put in the template.
   */
  groups?: readonly { label: string; fields: readonly F[]; locked?: string }[]
  /** The template's example rows (one cell per field in `order`) and its file name. */
  template: { fileName: string; rows: readonly (readonly string[])[] }
}

/** The fields this person can't map here (a locked group's). */
export function lockedFields<F extends string>(fields: ImportFields<F>): ReadonlySet<F> {
  return new Set((fields.groups ?? []).flatMap((g) => (g.locked ? g.fields : [])))
}

/** The template: the field labels, then the example rows, locked fields left out. */
export function templateRows<F extends string>(fields: ImportFields<F>): string[][] {
  const locked = lockedFields(fields)
  const keep = fields.order.map((f) => !locked.has(f))
  const open = (row: readonly string[]) => row.filter((_, i) => keep[i])
  return [open(fields.order.map((f) => fields.labels[f])), ...fields.template.rows.map(open)]
}
