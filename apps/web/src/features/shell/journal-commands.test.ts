import { describe, expect, it } from 'vitest'
import { journalNumberOf } from './journal-commands'
import { journalRowScore } from './journal-row'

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

describe('⌘K journal row rank', () => {
  it('puts the JE row above any match, so cmdk highlights it itself', () => {
    expect(journalRowScore('je:JE-0214')).toBeGreaterThan(1)
    expect(journalRowScore('finance:journals')).toBeNull()
  })
})
