import { describe, expect, it } from 'vitest'
import { emailDomainSuggestion, withDomain } from './email-typo'

describe('email typo hint', () => {
  it('suggests the common domain one or two edits away', () => {
    expect(emailDomainSuggestion('adaeze@gmial.com')).toBe('gmail.com')
    expect(emailDomainSuggestion('adaeze@gmail.co')).toBe('gmail.com')
    expect(emailDomainSuggestion('adaeze@yaho.com')).toBe('yahoo.com')
    expect(emailDomainSuggestion('adaeze@hotmal.com')).toBe('hotmail.com')
  })

  it('says nothing for a right domain, a company domain or a half-typed address', () => {
    expect(emailDomainSuggestion('adaeze@gmail.com')).toBeNull()
    expect(emailDomainSuggestion('adaeze@victoriagardens.ng')).toBeNull()
    expect(emailDomainSuggestion('adaeze@')).toBeNull()
    expect(emailDomainSuggestion('adaeze')).toBeNull()
  })

  it('swaps only the domain', () => {
    expect(withDomain(' adaeze@gmial.com ', 'gmail.com')).toBe('adaeze@gmail.com')
  })
})
