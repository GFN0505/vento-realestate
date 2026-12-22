import { describe, expect, it } from 'vitest'
import { MAX_IMPORT_FILE_BYTES } from '../import/schema'
import {
  addBoqImportRowsInput,
  fixBoqImportRowInput,
  fixBoqImportSectionInput,
  startBoqImportInput,
} from './import-schema'

// The bounds the import procedures put on what the browser sends (decision 0033).

const ID = '0192f6a0-0000-7000-8000-000000000001'
const start = {
  projectId: ID,
  fileName: 'VG2-BoQ.xlsx',
  fileBytes: 48_213,
  fileSha256: 'a'.repeat(64),
  headerRow: 6,
  mapping: { description: 'B', amount: 'F' },
  rowCount: 612,
}
const row = (rowNumber: number, cells: Record<string, string> = { description: 'x' }) => ({
  rowNumber,
  cells,
})

describe('start input', () => {
  it('accepts a normal file and a file of exactly 10 MB', () => {
    expect(startBoqImportInput.safeParse(start).success).toBe(true)
    expect(
      startBoqImportInput.safeParse({ ...start, fileBytes: MAX_IMPORT_FILE_BYTES }).success,
    ).toBe(true)
  })

  it('refuses a file over 10 MB with a message, and an empty file', () => {
    const over = startBoqImportInput.safeParse({ ...start, fileBytes: MAX_IMPORT_FILE_BYTES + 1 })
    expect(over.error?.issues[0]?.message).toBe('Choose a file of 10 MB or less.')
    expect(startBoqImportInput.safeParse({ ...start, fileBytes: 0 }).success).toBe(false)
  })

  it('leaves the 5,000-row limit to the service so it can name the count', () => {
    expect(startBoqImportInput.safeParse({ ...start, rowCount: 5_001 }).success).toBe(true)
    expect(startBoqImportInput.safeParse({ ...start, rowCount: 0 }).success).toBe(false)
  })

  it.each([
    ['a short hash', { fileSha256: 'a'.repeat(63) }],
    ['an upper-case hash', { fileSha256: 'A'.repeat(64) }],
    ['a blank file name', { fileName: '   ' }],
    ['a 201-character file name', { fileName: 'x'.repeat(201) }],
    ['a hidden character in the file name', { fileName: 'BoQ‮.xlsx' }],
    ['a heading row of 0', { headerRow: 0 }],
    ['a lower-case column', { mapping: { description: 'b' } }],
    ['a four-letter column', { mapping: { description: 'ABCD' } }],
    ['an unknown field', { mapping: { description: 'B', colour: 'C' } }],
    ['a sheet name over 100 characters', { sheetName: 'x'.repeat(101) }],
  ])('refuses %s', (_, change) => {
    expect(startBoqImportInput.safeParse({ ...start, ...change }).success).toBe(false)
  })

  it('refuses extra keys, so an organization id can’t ride along', () => {
    expect(startBoqImportInput.safeParse({ ...start, organizationId: ID }).success).toBe(false)
  })
})

describe('addRows input', () => {
  it('takes 500 rows and refuses 501, none, or a row sent twice', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => row(i + 1))
    expect(addBoqImportRowsInput.safeParse({ jobId: ID, rows: many(500) }).success).toBe(true)
    expect(addBoqImportRowsInput.safeParse({ jobId: ID, rows: many(501) }).success).toBe(false)
    expect(addBoqImportRowsInput.safeParse({ jobId: ID, rows: [] }).success).toBe(false)
    const twice = addBoqImportRowsInput.safeParse({ jobId: ID, rows: [row(7), row(7)] })
    expect(twice.error?.issues[0]?.message).toBe('Send each row once')
  })

  it('keeps a cell to 500 characters and only known fields', () => {
    const cell = (v: string) =>
      addBoqImportRowsInput.safeParse({ jobId: ID, rows: [row(1, { description: v })] })
    expect(cell('x'.repeat(500)).success).toBe(true)
    expect(cell('x'.repeat(501)).success).toBe(false)
    expect(
      addBoqImportRowsInput.safeParse({ jobId: ID, rows: [row(1, { colour: 'red' })] }).success,
    ).toBe(false)
  })

  it('refuses row 0 and a cell that isn’t text', () => {
    expect(addBoqImportRowsInput.safeParse({ jobId: ID, rows: [row(0)] }).success).toBe(false)
    expect(
      addBoqImportRowsInput.safeParse({
        jobId: ID,
        rows: [{ rowNumber: 1, cells: { quantity: 12 } }],
      }).success,
    ).toBe(false)
  })
})

describe('fix inputs', () => {
  const fix = (set: Record<string, unknown>) =>
    fixBoqImportRowInput.safeParse({ jobId: ID, rowNumber: 7, expectedVersion: 1, set })

  it('needs something to change, a known phase and a version of 1 or more', () => {
    expect(fix({}).success).toBe(false)
    expect(fix({ phase: 'mep' }).success).toBe(true)
    expect(fix({ phase: 'plumbing' }).success).toBe(false)
    expect(
      fixBoqImportRowInput.safeParse({
        jobId: ID,
        rowNumber: 7,
        expectedVersion: 0,
        set: { skip: true },
      }).success,
    ).toBe(false)
  })

  it('takes a material choice as create, unlinked or an id, and an area as an id or null', () => {
    expect(fix({ material: 'create' }).success).toBe(true)
    expect(fix({ material: 'unlinked' }).success).toBe(true)
    expect(fix({ material: { id: ID } }).success).toBe(true)
    expect(fix({ material: 'other' }).success).toBe(false)
    expect(fix({ areaId: null }).success).toBe(true)
    expect(fix({ areaId: 'block-c' }).success).toBe(false)
  })

  it('bounds a typed number to 40 characters and a section to 120', () => {
    expect(fix({ rate: '9'.repeat(41) }).success).toBe(false)
    expect(
      fixBoqImportSectionInput.safeParse({ jobId: ID, section: 'x'.repeat(121), phase: 'mep' })
        .success,
    ).toBe(false)
    expect(
      fixBoqImportSectionInput.safeParse({ jobId: ID, section: '  ', phase: 'mep' }).success,
    ).toBe(false)
  })
})

describe('review fixes', () => {
  it('refuses a NUL in any cell and hidden characters in the sheet name', () => {
    expect(
      addBoqImportRowsInput.safeParse({ jobId: ID, rows: [row(7, { description: 'a\u0000b' })] })
        .success,
    ).toBe(false)
    expect(startBoqImportInput.safeParse({ ...start, sheetName: 'Bill‮' }).success).toBe(false)
  })

  it('bounds each field on its own: 40 for numbers, 500 for a description', () => {
    expect(
      addBoqImportRowsInput.safeParse({ jobId: ID, rows: [row(7, { rate: '1'.repeat(41) })] })
        .success,
    ).toBe(false)
    expect(
      addBoqImportRowsInput.safeParse({ jobId: ID, rows: [row(7, { unit: 'x'.repeat(40) })] })
        .success,
    ).toBe(true)
  })
})
