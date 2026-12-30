import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// No number touches money in Taxes (Finance slice 10 plan §9): the maths, words and schemas may
// not parse, round or do arithmetic with JS numbers. Due days are whole days of the month.

const DIR = import.meta.dirname
const FORBIDDEN = /\b(parseFloat|parseInt|Math\.\w+|toPrecision)\b|\bNumber\(/

describe('taxes money files', () => {
  it('never use JS numbers for amounts', () => {
    const files = readdirSync(DIR).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    expect(files).toContain('taxes-maths.ts')
    for (const f of files) {
      const offending = readFileSync(`${DIR}/${f}`, 'utf8')
        .split('\n')
        .filter((line) => FORBIDDEN.test(line) && !line.trim().startsWith('//'))
      expect(offending, f).toEqual([])
    }
  })
})
