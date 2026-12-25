import { describe, expect, it } from 'vitest'
import { landingOf } from './ask-answer-links'

const SALE = '/sales/subscriptions/01900000-0000-7000-8000-000000000003'

describe('where an answer’s link lands', () => {
  it('is another page when the path differs', () => {
    expect(landingOf(`${SALE}?activity=1`, '/sales/overdue')).toBe('away')
    expect(landingOf('/sales/overdue', SALE)).toBe('away')
  })

  it('is the page already open when only the search differs', () => {
    expect(landingOf(SALE, SALE)).toBe('same_page')
    expect(landingOf('/sales/subscriptions?status=offered', '/sales/subscriptions')).toBe(
      'same_page',
    )
  })

  it('is the open record’s Activity with activity=1', () => {
    expect(landingOf(`${SALE}?activity=1`, SALE)).toBe('same_activity')
  })
})
