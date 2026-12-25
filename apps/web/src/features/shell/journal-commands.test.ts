import { describe, expect, it } from 'vitest'
import { journalNumberOf } from './journal-commands'

describe('⌘K journal numbers', () => {
  it('reads a JE number however it is typed', () => {
    expect(journalNumberOf('JE-0214')).toBe('JE-0214')
    expect(journalNumberOf('je 214')).toBe('JE-0214')
    expect(journalNumberOf(' JE12345 ')).toBe('JE-12345')
  })

  it('leaves anything else alone', () => {
    expect(journalNumberOf('RCT-0031')).toBeNull()
    expect(journalNumberOf('JE-')).toBeNull()
    expect(journalNumberOf('journals')).toBeNull()
  })
})
