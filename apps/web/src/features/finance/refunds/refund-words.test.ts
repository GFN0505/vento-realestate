import { describe, expect, it } from 'vitest'
import { femiRefund, zenithPayment } from './refund.fixture'
import { paymentWords, quoteLines, REFUND_COPY, refundHeadline } from './refund-words'

describe('refund words', () => {
  it('heads the card with what is due and what has been paid', () => {
    expect(refundHeadline(femiRefund)).toBe('Refund due ₦23,800,000.00 · ₦10,000,000.00 paid')
    expect(refundHeadline({ ...femiRefund, status: 'due' })).toBe('Refund due ₦23,800,000.00')
    expect(refundHeadline({ ...femiRefund, status: 'paid' })).toBe('Refund paid ₦23,800,000.00')
  })

  it('shows the terms’ share and clause, or the changed deduction and why', () => {
    expect(quoteLines(femiRefund)).toEqual({
      line: 'Received ₦28,000,000.00 · clause 9.2 · 15% kept ₦4,200,000.00',
      changed: null,
    })
    expect(
      quoteLines({ ...femiRefund, kept: '2000000.00', changeReason: 'Hardship agreed by the MD' }),
    ).toEqual({
      line: 'Received ₦28,000,000.00 · clause 9.2 · ₦2,000,000.00 kept instead of ₦4,200,000.00 (15%)',
      changed: 'Deduction changed: Hardship agreed by the MD',
    })
    expect(
      quoteLines({ ...femiRefund, termsPercent: '0.00', clause: null, kept: '0.00' }).line,
    ).toBe('Received ₦28,000,000.00 · nothing kept')
  })

  it('reads a payment with its account, reference and who recorded it; foreign with its naira', () => {
    expect(paymentWords(zenithPayment)).toEqual({
      amount: '₦10,000,000.00',
      ngn: null,
      meta: '25 Nov 2026 · Zenith Bank ··1234 · Ref TRF-0091 · Aisha Bello',
    })
    const gbp = {
      ...zenithPayment,
      currency: 'GBP' as const,
      amount: '5000.00',
      amountNgn: '9800000.00',
      fx: { rate: '1960.000000', source: 'cbn_official' as const, date: '2026-11-25' },
      bankReference: null,
    }
    expect(paymentWords(gbp)).toMatchObject({
      amount: '£5,000.00',
      ngn: '≈ ₦9,800,000.00 at ₦1,960/£',
      meta: '25 Nov 2026 · Zenith Bank ··1234 · Aisha Bello',
    })
  })

  it('names the amount on the button, and the limit when it is more than is due', () => {
    expect(REFUND_COPY.confirm('13800000', 'NGN')).toBe('Record ₦13,800,000.00 refund')
    expect(REFUND_COPY.confirm('', 'NGN')).toBe('Record refund')
    expect(REFUND_COPY.confirm('12.', 'NGN')).toBe('Record refund')
    expect(REFUND_COPY.overDue('13800000.00', 'NGN')).toBe('Only ₦13,800,000.00 is still due.')
    expect(REFUND_COPY.recorded('13800000.00', 'NGN')).toBe('Refund of ₦13,800,000.00 recorded')
  })

  it('never uses AML words', () => {
    const all = [
      ...Object.values(REFUND_COPY).filter((v) => typeof v === 'string'),
      refundHeadline(femiRefund),
      quoteLines(femiRefund).line,
    ]
    for (const words of all) {
      expect(words).not.toMatch(/\bAML\b|\bheld\b|review|compliance|flag|suspicious/i)
    }
  })
})
