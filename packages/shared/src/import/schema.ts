import { z } from 'zod'

// Spreadsheet import, kind-neutral (decision 0033). The browser reads the file; the server
// receives only the mapped cells as text, stages them, checks every value itself and writes
// nothing to the target until Import. Each brick adds its kind, fields and row checker.

// Finance slice 14 (decision 0094): `bank_statement`, a bank account's statement.
export const IMPORT_KINDS = ['boq', 'sales_register', 'bank_statement'] as const
export type ImportKind = (typeof IMPORT_KINDS)[number]

/**
 * `staged → imported → undone`, or `staged → discarded` (cancelled, replaced or unused 24 h).
 * On a project whose original budget is kept, `staged → waiting → imported | staged` (decision
 * 0038): a waiting job waits for approval, and the 24-hour sweep leaves it alone.
 */
export const IMPORT_STATUSES = ['staged', 'waiting', 'imported', 'undone', 'discarded'] as const
export type ImportStatus = (typeof IMPORT_STATUSES)[number]

export const IMPORT_ROW_KINDS = ['item', 'heading', 'subtotal'] as const
export type ImportRowKind = (typeof IMPORT_ROW_KINDS)[number]

export const IMPORT_ROW_STATUSES = ['ready', 'needs_fix', 'skipped'] as const
export type ImportRowStatus = (typeof IMPORT_ROW_STATUSES)[number]

/** Rows per import (question 19); a file over it is refused before upload. */
export const MAX_IMPORT_ROWS = 5_000
/** Rows per addRows call: about 150 KB, well under the 1 MiB body limit. */
export const IMPORT_BATCH_ROWS = 500
/** File size the browser reads (question 19). */
export const MAX_IMPORT_FILE_BYTES = 10 * 1024 * 1024
/** Characters per cell the server keeps. */
export const MAX_IMPORT_CELL = 500
/** A staged job unused this long is discarded (on the next start, and by the daily sweep). */
export const STAGED_IMPORT_HOURS = 24
/** A discarded job's row is deleted by the sweep after this many days. */
export const DISCARDED_IMPORT_DAYS = 7

/** A spreadsheet column: "A" to "ZZZ". */
export const columnLetter = z.string().regex(/^[A-Z]{1,3}$/, { message: 'Pick a column' })

/**
 * A row's problem: `error` blocks Import until fixed or skipped; `note` is shown and kept ("rate
 * rounded to the kobo", "New material: Cement 42.5R").
 */
export const importProblem = z.object({
  field: z.string(),
  code: z.string(),
  message: z.string(),
  severity: z.enum(['error', 'note']),
})
export type ImportProblem = z.infer<typeof importProblem>
