import { describe, expect, it } from 'vitest'
import { LATE_PAYSTACK_RECEIPT, PAYSTACK_RECEIPT } from '@/test/receipt-snapshot-fixture'
import { receiptEmail } from './receipt'

// The receipt email (payments plan §7; Finance slice 13 plan §2 rule 9): a Paystack receipt dated
// later than Paystack was paid says, in the first line, the day the buyer paid.

describe('receipt email', () => {
  it('adds the day Paystack was paid when the receipt is dated later', () => {
    const { text, html } = receiptEmail(LATE_PAYSTACK_RECEIPT)
    const first =
      'Thank you, Adaeze. We received ₦2,479,167.00 on 1 Dec 2026 for Unit C-09, Victoria Gardens Phase 2. You paid on 28 Nov 2026 through Paystack.'
    expect(text.split('\n')[0]).toBe(first)
    expect(html).toContain('You paid on 28 Nov 2026 through Paystack.')
  })

  it('says nothing more when the receipt is dated the day Paystack was paid', () => {
    const { text } = receiptEmail(PAYSTACK_RECEIPT)
    expect(text.split('\n')[0]).toBe(
      'Thank you, Adaeze. We received ₦2,479,167.00 on 5 Dec 2026 for Unit C-09, Victoria Gardens Phase 2.',
    )
    expect(text).not.toContain('through Paystack')
  })

  it('never names who matched the payment', () => {
    expect(receiptEmail(LATE_PAYSTACK_RECEIPT).text).not.toMatch(/Matched|Unmatched/)
  })
})
