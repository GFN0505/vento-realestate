import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readStatementRow, statementMappingProblem } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { draftFor, stagedRows } from '@/features/import/import-draft'
import { parseFile } from '@/features/import/parse-file'
import { statementFields } from './statement-fields'

// The e2e sample statements (Wema ··6789, the golden thread's Victoria Gardens account) read the
// way a bank's export does: title rows, then the headings, the lines and a closing row.

const dir = join(import.meta.dirname, '../../../../e2e/fixtures/statements')

async function read(name: string, kind: 'csv' | 'xlsx') {
  const bytes = readFileSync(join(dir, name))
  // In this realm: under jsdom a Node Buffer's ArrayBuffer fails instanceof.
  const buffer = new Uint8Array(bytes).buffer as ArrayBuffer
  const sheets = await parseFile(kind, buffer)
  const draft = draftFor(statementFields, {
    fileName: name,
    fileBytes: bytes.byteLength,
    fileSha256: 'x',
    sheets,
  })
  const lines = stagedRows(statementFields, draft).map((r) =>
    readStatementRow(r.cells, 'two_columns', '2027-01-01'),
  )
  return { draft, lines }
}

describe.each([
  ['wema-statement.csv', 'csv'],
  ['wema-statement.xlsx', 'xlsx'],
] as const)('the sample statement %s', (name, kind) => {
  it('finds the headings under the title rows and maps every column', async () => {
    const { draft } = await read(name, kind)
    expect(draft.headingRow).toBe(6)
    expect(draft.mapping).toEqual({
      date: 'A',
      narration: 'C',
      reference: 'D',
      debit: 'E',
      credit: 'F',
      balance: 'G',
    })
    expect(statementMappingProblem(draft.mapping)).toBeNull()
  })

  it('reads 8 credits and 3 debits, and leaves the closing row out', async () => {
    const { lines } = await read(name, kind)
    const directions = lines.flatMap((l) => (l.kind === 'line' ? [l.direction] : []))
    expect(directions.filter((d) => d === 'credit')).toHaveLength(8)
    expect(directions.filter((d) => d === 'debit')).toHaveLength(3)
    expect(lines.filter((l) => l.kind !== 'line')).toHaveLength(1)
  })
})
