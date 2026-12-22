import { describe, expect, it } from 'vitest'
import { tidyChanges } from './activity-changes'

describe('tidyChanges', () => {
  it('names countries and time zones instead of their codes', () => {
    expect(
      tidyChanges([
        { label: 'Country of residence', before: 'NG', after: 'GB' },
        { label: 'Time zone', before: null, after: 'America/New_York' },
      ]),
    ).toEqual([
      { label: 'Country of residence', before: 'Nigeria', after: 'United Kingdom' },
      { label: 'Time zone', before: null, after: 'New York' },
    ])
  })

  it('folds fields that were only added into one line, keeping single ones as they are', () => {
    expect(
      tidyChanges([
        { label: 'PEP answer', before: null, after: 'Added' },
        { label: 'City', before: null, after: 'Manchester' },
        { label: 'ID scan', before: null, after: 'Added' },
        { label: 'Email', before: null, after: 'Changed' },
      ]),
    ).toEqual([
      { label: 'Added', before: null, after: 'PEP answer, ID scan' },
      { label: 'City', before: null, after: 'Manchester' },
      { label: 'Email', before: null, after: 'Changed' },
    ])
  })
})
