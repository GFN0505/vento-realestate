import { describe, expect, it } from 'vitest'
import { dateTakenWords } from './price-list-approve'

describe('the date-taken words', () => {
  it('agrees with plural and singular list names', () => {
    expect(dateTakenWords('Phase 2 prices', '2026-12-07')).toBe(
      'Phase 2 prices already start on 7 Dec 2026.',
    )
    expect(dateTakenWords('Launch list', '2026-12-07')).toBe(
      'Launch list already starts on 7 Dec 2026.',
    )
    expect(dateTakenWords('Phase 3', '2026-12-07')).toBe('Phase 3 already starts on 7 Dec 2026.')
  })
})
