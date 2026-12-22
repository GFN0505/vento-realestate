import { describe, expect, it } from 'vitest'
import { readAsLine } from './preview-notes'
import { rowFixture } from './register.fixture'

const note = (code: string, message: string) => ({
  field: 'contractPrice',
  code,
  message,
  severity: 'note' as const,
})

describe('how amounts were read, once for the page', () => {
  it('gives one example of a short amount read in full', () => {
    const rows = [
      rowFixture({ problems: [note('money_read_as', 'Read 85m as ₦85,000,000.00')] }),
      rowFixture({ problems: [note('money_read_as', 'Read 40m as ₦40,000,000.00')] }),
    ]
    expect(readAsLine(rows)).toBe('Short amounts are read in full, like 85m as ₦85,000,000.00.')
  })

  it('says nothing when every amount was written out', () => {
    expect(readAsLine([rowFixture()])).toBeNull()
  })
})
