import type { ImportFields } from './import-fields'
import type { ReadFile } from './read-file'

/* A small kind for the shared steps' tests: a name and a quantity, the name required. */

type Field = 'name' | 'quantity'

export const testFields: ImportFields<Field> = {
  order: ['name', 'quantity'],
  labels: { name: 'Name', quantity: 'Quantity' },
  synonyms: { name: ['name', 'description'], quantity: ['qty', 'quantity'] },
  limits: { name: 50, quantity: 20 },
  maxRows: 3,
  mappingProblem: (m) => (m.name ? null : 'Map a column to Name.'),
  template: { fileName: 'test-template.csv', rows: [['Cement', '2']] },
}

export const testFile = (rows: string[][], name = ''): ReadFile => ({
  fileName: 'file.csv',
  fileBytes: 10,
  fileSha256: 'a'.repeat(64),
  sheets: [{ name, rows }],
})
