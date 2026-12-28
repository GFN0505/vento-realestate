import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// No number touches money on a bill (plan §9): the maths and schemas may not parse, round or do
// arithmetic with JS numbers. The words file reads calendar parts (a month's index) only.

const DIR = import.meta.dirname
const CALENDAR_ONLY = new Set(['bills-words.ts'])
const FORBIDDEN = /\b(parseFloat|parseInt|Math\.\w+|toPrecision)\b|\bNumber\(/

describe('bill money files', () => {
  it('never use JS numbers for amounts', () => {
    const files = readdirSync(DIR).filter(
      (f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !CALENDAR_ONLY.has(f),
    )
    expect(files).toContain('bills-maths.ts')
    for (const f of files) {
      const offending = readFileSync(`${DIR}/${f}`, 'utf8')
        .split('\n')
        .filter((line) => FORBIDDEN.test(line) && !line.trim().startsWith('//'))
      expect(offending, f).toEqual([])
    }
  })
})
