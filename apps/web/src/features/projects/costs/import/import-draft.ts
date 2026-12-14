import type { BoqImportField } from '@vento/shared'
import * as shared from '@/features/import/import-draft'
import type { ReadFile } from '@/features/import/read-file'
import { BOQ_FIELDS } from './boq-fields'

/* The shared import draft (features/import/import-draft.ts), bound to the BoQ's fields. */

export type Draft = shared.ImportDraft<BoqImportField>

export const draftFor = (file: ReadFile, sheet?: number): Draft =>
  shared.draftFor(BOQ_FIELDS, file, sheet)

export const withHeadingRow = (d: Draft, wanted: number): Draft =>
  shared.withHeadingRow(BOQ_FIELDS, d, wanted)

export const stagedRows = (d: Draft) => shared.stagedRows(BOQ_FIELDS, d)

export { sheetName } from '@/features/import/import-draft'
