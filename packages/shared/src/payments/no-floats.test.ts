import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// No number touches money in payments (plan §4): the money files may not parse, round or do
// arithmetic with JS numbers. Dates and words handle calendar parts only, and the payment
// reference reads sale numbers only, so they're left out.

const DIR = import.meta.dirname
const CALENDAR_ONLY = new Set(['dates.ts', 'words.ts', 'payment-reference.ts'])
const FORBIDDEN = /\b(parseFloat|parseInt|Math\.\w+|toPrecision)\b|\bNumber\(/

describe('payments money files', () => {
  it('never use JS numbers for amounts', () => {
    const files = readdirSync(DIR).filter(
      (f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !CALENDAR_ONLY.has(f),
    )
    expect(files).toContain('schedule.ts')
    for (const f of files) {
      const offending = readFileSync(`${DIR}/${f}`, 'utf8')
        .split('\n')
        .filter((line) => FORBIDDEN.test(line) && !line.trim().startsWith('//'))
      expect(offending, f).toEqual([])
    }
  })
})
