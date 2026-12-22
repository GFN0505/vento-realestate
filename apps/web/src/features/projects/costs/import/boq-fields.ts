import {
  BOQ_CELL_LIMITS,
  BOQ_FIELD_LABELS,
  BOQ_FIELD_SYNONYMS,
  BOQ_IMPORT_FIELDS,
  type BoqImportField,
  MAX_IMPORT_ROWS,
  mappingProblem,
} from '@vento/shared'
import type { ImportFields } from '@/features/import/import-fields'
import type { ReadFile } from '@/features/import/read-file'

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

/** Example rows that import cleanly into any project: no area (T7), phases every project has. */
const TEMPLATE_ROWS = [
  [
    'Cement for foundations',
    'Dangote 42.5R, 50 kg',
    'bag',
    '1575',
    '8600',
    '',
    'Substructure',
    '2.1',
    'Cement 42.5R',
    '',
  ],
  [
    'Provisional sum, external works',
    '',
    'sum',
    '1',
    '',
    '15000000',
    'External works',
    '7.9',
    '',
    '',
  ],
]

/** The BoQ's fields for the shared import steps. */
export const BOQ_FIELDS: ImportFields<BoqImportField> = {
  order: BOQ_IMPORT_FIELDS,
  labels: BOQ_FIELD_LABELS,
  synonyms: BOQ_FIELD_SYNONYMS,
  limits: BOQ_CELL_LIMITS,
  maxRows: MAX_IMPORT_ROWS,
  mappingProblem,
  likelySheet,
  template: { fileName: 'boq-template.csv', rows: TEMPLATE_ROWS },
}
