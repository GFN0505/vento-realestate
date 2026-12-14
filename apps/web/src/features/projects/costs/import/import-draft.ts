import type { BoqImportField } from '@vento/shared'
import * as kind from '@/features/import/import-draft'
import type { ReadFile } from '@/features/import/read-file'
import { BOQ_FIELDS } from './boq-fields'

/* The shared import draft (features/import/import-draft.ts), bound to the BoQ's fields. */

export type Draft = kind.ImportDraft<BoqImportField>

export const draftFor = (file: ReadFile, sheet?: number): Draft =>
  kind.draftFor(BOQ_FIELDS, file, sheet)

export const withHeadingRow = (d: Draft, wanted: number): Draft =>
  kind.withHeadingRow(BOQ_FIELDS, d, wanted)

export const stagedRows = (d: Draft) => kind.stagedRows(BOQ_FIELDS, d)

export { sheetName } from '@/features/import/import-draft'
