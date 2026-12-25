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

  it('reads stored dates as 25 Nov 2026 and stored amounts as money in the record’s currency', () => {
    expect(
      tidyChanges(
        [
          { label: 'Ends on', before: '2027-04-10', after: '2027-07-11' },
          { label: 'Regular instalment', before: '2178.00', after: '1960.50' },
          { label: 'Size (m²)', before: null, after: '120.00' },
          { label: 'Discount limit (%)', before: null, after: '5.00' },
        ],
        'GBP',
      ),
    ).toEqual([
      { label: 'Ends on', before: '10 Apr 2027', after: '11 Jul 2027' },
      { label: 'Regular instalment', before: '£2,178.00', after: '£1,960.50' },
      { label: 'Size (m²)', before: null, after: '120.00' },
      { label: 'Discount limit (%)', before: null, after: '5.00' },
    ])
  })

  it('leaves out the bare Other details changed line', () => {
    expect(
      tidyChanges([
        { label: 'Other details changed', before: null, after: null },
        { label: 'Total', before: null, after: '89250000.00' },
      ]),
    ).toEqual([{ label: 'Total', before: null, after: '₦89,250,000.00' }])
  })

  it('shows a list price in naira on a sale in another currency, and the sale’s own in its currency', () => {
    expect(
      tidyChanges(
        [
          { label: 'List price', before: null, after: '90000000.00' },
          { label: 'Contract price', before: null, after: '45000.00' },
        ],
        'GBP',
      ),
    ).toEqual([
      { label: 'List price', before: null, after: '₦90,000,000.00' },
      { label: 'Contract price', before: null, after: '£45,000.00' },
    ])
  })
})
