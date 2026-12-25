import { describe, expect, it } from 'vitest'
import { importedToast, leftOutRows, replaceTitle, rowsText } from './tb-words'

describe('Import trial balance words', () => {
  it('asks with the real counts', () => {
    expect(replaceTitle(1, 3)).toBe('Replace 1 typed line with 3 from the file?')
    expect(replaceTitle(18, 42)).toBe('Replace 18 typed lines with 42 from the file?')
    expect(rowsText(1)).toBe('1 row is')
    expect(rowsText(2)).toBe('2 rows are')
  })

  it('counts the file rows on the left-out accounts, not the accounts', () => {
    const rows = [{ code: '2200' }, { code: ' 2200' }, { code: '1240' }]
    const skipped = [{ code: '2200', ngn: '1.00', why: 'Worked out' }]
    expect(leftOutRows(rows, skipped)).toBe(2)
  })

  it('says what was imported and left out', () => {
    expect(importedToast(3, 2)).toBe('3 lines imported · 2 rows left out')
    expect(importedToast(1, 0)).toBe('1 line imported')
  })
})
