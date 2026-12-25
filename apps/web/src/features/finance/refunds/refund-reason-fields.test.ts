import { describe, expect, it } from 'vitest'
import { REASON_FIELDS } from './refund-values'

describe('refund refusals said at a field', () => {
  it.each(['books_before_start', 'books_locked'])('says %s under the paid-on date', (reason) => {
    expect(REASON_FIELDS[reason]).toBe('paidOn')
  })

  it('keeps the earlier refusals on their own fields', () => {
    expect(REASON_FIELDS.paid_on).toBe('paidOn')
    expect(REASON_FIELDS.fx_needed).toBe('fx.rate')
    expect(REASON_FIELDS.fx_date_invalid).toBe('fx.date')
    expect(REASON_FIELDS.over_due).toBe('amount')
  })

  it('leaves an unknown refusal for the footer', () => {
    expect(REASON_FIELDS.something_else).toBeUndefined()
  })
})
