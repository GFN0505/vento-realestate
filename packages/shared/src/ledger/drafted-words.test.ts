import { describe, expect, it } from 'vitest'
import { draftedAndApprovedText } from './words'

describe('a manual journal’s drafter and approver', () => {
  it('names both on one line, the approver in lower case after the drafter', () => {
    expect(draftedAndApprovedText('Tunde Ola', 'Aisha Bello')).toBe(
      'Drafted by Tunde Ola · approved by Aisha Bello',
    )
  })

  it('names only the drafter before anyone has approved', () => {
    expect(draftedAndApprovedText('Tunde Ola', null)).toBe('Drafted by Tunde Ola')
  })
})
