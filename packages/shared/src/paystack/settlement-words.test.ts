import { describe, expect, it } from 'vitest'
import {
  flaggedSettlementMessage,
  lastSettlementText,
  settlementCheckWords,
} from './settlement-words'

const ON = '2027-01-14'

describe('Paystack settlement words', () => {
  it('says how far a settlement is from its payments, either way', () => {
    const short = { check: 'differs' as const, difference: '-2000.00', currency: 'NGN' }
    expect(settlementCheckWords(short)).toBe('₦2,000.00 short of its payments')
    expect(settlementCheckWords({ ...short, difference: '500.00' })).toBe(
      '₦500.00 more than its payments',
    )
  })

  it('reads the card’s rose line as a sentence for every check', () => {
    expect(
      flaggedSettlementMessage(ON, { check: 'differs', difference: '-2000.00', currency: 'NGN' }),
    ).toBe('Settlement on 14 Jan 2027 is ₦2,000.00 short of its payments. Check it in Paystack.')
    expect(
      flaggedSettlementMessage(ON, {
        check: 'deducted',
        difference: '-1500.00',
        currency: 'NGN',
        deductions: '1500.00',
      }),
    ).toBe('Paystack took ₦1,500.00 from the settlement on 14 Jan 2027. Check it in Paystack.')
    expect(
      flaggedSettlementMessage(ON, { check: 'deducted', difference: '0.00', currency: 'NGN' }),
    ).toBe('Paystack took a deduction from the settlement on 14 Jan 2027. Check it in Paystack.')
    expect(
      flaggedSettlementMessage(ON, { check: 'unknown', difference: '0.00', currency: 'NGN' }),
    ).toBe(
      'Settlement on 14 Jan 2027 has payments Paystack couldn’t confirm. Check it in Paystack.',
    )
    expect(
      flaggedSettlementMessage(ON, { check: 'not_naira', difference: '0.00', currency: 'USD' }),
    ).toBe('Settlement on 14 Jan 2027 was paid in USD, not posted. Check it in Paystack.')
  })

  it('counts the payments Paystack couldn’t confirm when it knows them', () => {
    const f = { check: 'unknown' as const, difference: '0.00', currency: 'NGN' }
    expect(settlementCheckWords({ ...f, unknownCount: 1 })).toBe(
      '1 payment Paystack couldn’t confirm',
    )
    expect(settlementCheckWords({ ...f, unknownCount: 3 })).toBe(
      '3 payments Paystack couldn’t confirm',
    )
  })

  it('writes the card’s last settlement without the year', () => {
    expect(
      lastSettlementText('2027-01-02', '6968167.00', {
        check: 'agrees',
        difference: '0.00',
        currency: 'NGN',
      }),
    ).toBe('Last settlement 2 Jan · ₦6,968,167.00 · adds up')
  })
})
