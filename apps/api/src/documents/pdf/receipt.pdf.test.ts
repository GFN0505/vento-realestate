import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { pdfText } from '@/test/pdf-text'
import { LATE_PAYSTACK_RECEIPT, PAYSTACK_RECEIPT } from '@/test/receipt-snapshot-fixture'
import { ReceiptDocument } from './receipt'

// The receipt PDF (decision 0037; Finance slice 13 plan §2 rule 9): a Paystack receipt dated
// later than Paystack was paid says when the buyer paid, so the buyer's money never looks late.

const doc = (s: typeof PAYSTACK_RECEIPT) =>
  createElement(ReceiptDocument, { snapshot: s, logo: null, reversed: null })

describe('receipt PDF', () => {
  it('says when Paystack was paid when the receipt is dated later', () => {
    const text = pdfText(doc(LATE_PAYSTACK_RECEIPT))
    expect(text).toContain('1 Dec 2026')
    expect(text).toContain('Paid 28 Nov 2026 through Paystack.')
  })

  it('leaves the line out when the receipt is dated the day Paystack was paid', () => {
    const text = pdfText(doc(PAYSTACK_RECEIPT))
    expect(text).toContain('5 Dec 2026')
    expect(text).not.toContain('through Paystack.')
  })

  it('leaves the line out for a receipt that never came through Paystack', () => {
    const { paidThroughPaystackOn: _, ...manual } = LATE_PAYSTACK_RECEIPT
    expect(pdfText(doc(manual))).not.toContain('through Paystack')
  })
})
