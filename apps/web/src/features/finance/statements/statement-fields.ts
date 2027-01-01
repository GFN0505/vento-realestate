import {
  fieldOfHeading,
  headingKey,
  MAX_STATEMENT_ROWS,
  STATEMENT_CELL_LIMITS,
  STATEMENT_FIELD_LABELS,
  STATEMENT_FIELDS,
  STATEMENT_SYNONYMS,
  type StatementField,
  statementMappingProblem,
} from '@vento/shared'
import { readJson, writeItem } from '@vento/ui/lib/storage'
import { columnsOf, type ImportDraft } from '@/features/import/import-draft'
import type { ImportFields, ImportMapping } from '@/features/import/import-fields'

/*
 * A bank statement's fields for the shared import steps (Finance slice 14 plan §5, §7): Date,
 * Narration, Credit and Debit or one signed Amount, Balance and Reference, matched by the
 * headings Nigerian banks use.
 */

export const statementFields: ImportFields<StatementField> = {
  order: STATEMENT_FIELDS,
  labels: STATEMENT_FIELD_LABELS,
  synonyms: STATEMENT_SYNONYMS,
  limits: STATEMENT_CELL_LIMITS,
  maxRows: MAX_STATEMENT_ROWS,
  mappingProblem: (mapping) => statementMappingProblem(mapping)?.message ?? null,
  suggest: fieldOfHeading,
  groups: [
    { label: 'Line', fields: ['date', 'narration', 'reference'] },
    { label: 'Money', fields: ['credit', 'debit', 'amount', 'balance'] },
  ],
  // Statements come from the bank's own export: there is no template to offer.
  template: { fileName: 'bank-statement.csv', rows: [] },
}

/** The headings last used on this account, on this device. */
export type SavedHeadings = Partial<Record<StatementField, string>>

const key = (accountId: string) => `vento:finance:statement-columns:${accountId}`

const isHeadings = (v: unknown): v is SavedHeadings =>
  typeof v === 'object' &&
  v !== null &&
  Object.entries(v).every(
    ([f, h]) => (STATEMENT_FIELDS as readonly string[]).includes(f) && typeof h === 'string',
  )

/**
 * The map is remembered per account by its headings, not its letters, so a bank adding a column
 * doesn't break it. The server keeps the account's copy at Import (the account row returns it);
 * this device keeps one too, for an account row read before the import finished.
 */
export const savedHeadings = (accountId: string) => readJson(key(accountId), isHeadings)

export function rememberHeadings(accountId: string, draft: ImportDraft<StatementField>) {
  writeItem(key(accountId), JSON.stringify(headingsOf(draft)))
}

/** Field → the heading text in its column, as the server takes it at start. */
export function headingsOf(draft: ImportDraft<StatementField>): SavedHeadings {
  const columns = columnsOf(draft)
  const out: SavedHeadings = {}
  for (const [field, letter] of Object.entries(draft.mapping) as [StatementField, string][]) {
    const heading = columns.find((c) => c.letter === letter)?.heading
    if (heading) out[field] = heading.slice(0, 100)
  }
  return out
}

/**
 * The saved headings laid on this file: every one found (case and spaces ignored) and the
 * mapping complete, or null, when the person maps by hand.
 */
export function mappingFromSaved(
  draft: ImportDraft<StatementField>,
  saved: SavedHeadings | null,
): ImportMapping<StatementField> | null {
  if (!saved || Object.keys(saved).length === 0) return null
  const columns = columnsOf(draft)
  const mapping: ImportMapping<StatementField> = {}
  for (const [field, heading] of Object.entries(saved) as [StatementField, string][]) {
    const column = columns.find((c) => headingKey(c.heading) === headingKey(heading))
    if (!column) return null
    mapping[field] = column.letter
  }
  return statementMappingProblem(mapping) ? null : mapping
}
