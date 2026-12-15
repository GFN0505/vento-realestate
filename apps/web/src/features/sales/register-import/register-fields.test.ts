import { describe, expect, it } from 'vitest'
import { draftFor } from '@/features/import/import-draft'
import { templateRows } from '@/features/import/import-fields'
import type { ReadFile } from '@/features/import/read-file'
import { registerFields } from './register-fields'

const file = (rows: string[][]): ReadFile => ({
  fileName: 'register.csv',
  fileBytes: 100,
  fileSha256: 'a'.repeat(64),
  sheets: [{ name: 'Sheet1', rows }],
})

const HEADINGS = [
  'Unit No',
  'Type',
  'Client name',
  'Phone',
  'Price',
  'Date of sale',
  'Amount paid',
  'As at',
]

describe('the sales register fields', () => {
  it('groups the fields Unit · Buyer · Sale · Paid to date', () => {
    expect(registerFields().groups?.map((g) => g.label)).toEqual([
      'Unit',
      'Buyer',
      'Sale',
      'Paid to date',
    ])
  })

  it('matches a typical register’s headings', () => {
    const draft = draftFor(
      registerFields(),
      file([HEADINGS, ['A-01', 'Terrace', 'Ada', '0803', '85m', '1/3/2025', '40m', '30/11/2026']]),
    )
    expect(draft.mapping).toMatchObject({
      unitNumber: 'A',
      unitType: 'B',
      buyerName: 'C',
      phone: 'D',
      contractPrice: 'E',
      subscribedOn: 'F',
      paidToDate: 'G',
      paidAsAt: 'H',
    })
  })

  it('never suggests a locked Paid to date column, and leaves it out of the template', () => {
    const fields = registerFields('Only people who record receipts import paid to date.')
    const draft = draftFor(
      fields,
      file([HEADINGS, ['A-01', 'Terrace', 'Ada', '0803', '85m', '1/3/2025', '40m', '30/11/2026']]),
    )
    expect(draft.mapping.paidToDate).toBeUndefined()
    expect(templateRows(fields)[0]).not.toContain('Paid to date')
    expect(templateRows(registerFields())[0]).toContain('Paid to date')
  })

  it('asks for the unit number first, and refuses paid to date it may not bring', () => {
    expect(registerFields().mappingProblem({})).toBe('Map a column to Unit number.')
    const locked = registerFields('locked')
    expect(
      locked.mappingProblem({
        unitNumber: 'A',
        unitType: 'B',
        buyerName: 'C',
        phone: 'D',
        contractPrice: 'E',
        subscribedOn: 'F',
        paidToDate: 'G',
      }),
    ).toBe('Only people who record receipts import paid to date.')
  })

  it('has no ID, BVN or NIN field to map a column to', () => {
    const labels = Object.values(registerFields().labels).join(' ').toLowerCase()
    expect(labels).not.toMatch(/\b(bvn|nin|id number)\b/)
  })
})
