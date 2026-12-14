import type { ImportFields } from './import-fields'
import type { ReadFile } from './read-file'

/* A small kind for the shared steps' tests: a name and a quantity, the name required. */

type Field = 'name' | 'quantity' | 'paid'

export const testFields: ImportFields<Field> = {
  order: ['name', 'quantity'],
  labels: { name: 'Name', quantity: 'Quantity', paid: 'Paid' },
  synonyms: { name: ['name', 'description'], quantity: ['qty', 'quantity'], paid: ['paid'] },
  limits: { name: 50, quantity: 20, paid: 20 },
  maxRows: 3,
  mappingProblem: (m) => (m.name ? null : 'Map a column to Name.'),
  template: { fileName: 'test-template.csv', rows: [['Cement', '2']] },
}

/** The same kind with groups, the paid group locked, and an exact-match suggester. */
export const groupedFields: ImportFields<Field> = {
  ...testFields,
  order: ['name', 'quantity', 'paid'],
  groups: [
    { label: 'Item', fields: ['name', 'quantity'] },
    { label: 'Paid to date', fields: ['paid'], locked: 'Only finance imports paid to date.' },
  ],
  suggest: (heading) =>
    (['name', 'quantity', 'paid'] as const).find((f) => heading.trim().toLowerCase() === f) ?? null,
  template: { fileName: 'test-template.csv', rows: [['Cement', '2', '500']] },
}

export const testFile = (rows: string[][], name = ''): ReadFile => ({
  fileName: 'file.csv',
  fileBytes: 10,
  fileSha256: 'a'.repeat(64),
  sheets: [{ name, rows }],
})
