import { describe, expect, it } from 'vitest'
import { bankFirstPayLines, bankPayLine } from './pay-words'
import {
  CHECK_LETTERS,
  checkLetter,
  parsePaymentReference,
  paymentReference,
} from './payment-reference'

const digits = (n: number) => String(n).padStart(4, '0')

describe('payment reference', () => {
  it('is SUB, at least four digits and the check letter', () => {
    expect(paymentReference(142)).toBe('SUB0142G')
    expect(paymentReference(1)).toBe('SUB0001R')
    expect(paymentReference(23)).toBe('SUB0023T')
    expect(paymentReference(123456)).toMatch(/^SUB123456[A-Z]$/)
  })

  it('reads back only with its right letter touching the digits', () => {
    expect(parsePaymentReference('SUB0142G')).toBe(142)
    expect(parsePaymentReference(' sub0142g ')).toBe(142)
    expect(parsePaymentReference('SUB0142X')).toBeNull()
    expect(parsePaymentReference('SUB0142')).toBeNull()
    expect(parsePaymentReference('SUB0142 G')).toBeNull()
    expect(parsePaymentReference('SUB0142GA')).toBeNull()
    expect(parsePaymentReference('SUB0000T')).toBeNull()
  })

  it('catches every single wrong digit over 20,000 sale numbers', () => {
    let missed = 0
    for (let n = 1; n <= 20_000; n++) {
      const d = digits(n)
      for (let i = 0; i < d.length; i++) {
        for (const c of '0123456789') {
          if (c === d[i]) continue
          const m = Number(d.slice(0, i) + c + d.slice(i + 1))
          if (m > 0 && checkLetter(m) === checkLetter(n)) missed++
        }
      }
    }
    expect(missed).toBe(0)
  })

  it('catches every swap of two neighbouring digits over 20,000 sale numbers', () => {
    let missed = 0
    for (let n = 1; n <= 20_000; n++) {
      const d = digits(n)
      for (let i = 0; i + 1 < d.length; i++) {
        if (d[i] === d[i + 1]) continue
        const m = Number(d.slice(0, i) + d[i + 1] + d[i] + d.slice(i + 2))
        if (m > 0 && checkLetter(m) === checkLetter(n)) missed++
      }
    }
    expect(missed).toBe(0)
  })
})

describe('the check letter table', () => {
  it('never changes: it is printed on letters that must keep matching', () => {
    expect(CHECK_LETTERS).toBe('TRWAGMYFPDXBNJZSQVHLCKE')
    expect(new Set(CHECK_LETTERS).size).toBe(23)
  })
})

describe('parsePaymentReference: edges', () => {
  it('reads three-digit (padded), five and six digit sale numbers back', () => {
    for (const n of [7, 999, 10_000, 99_999, 123_456]) {
      expect(parsePaymentReference(paymentReference(n))).toBe(n)
      expect(parsePaymentReference(paymentReference(n).toLowerCase())).toBe(n)
    }
    expect(paymentReference(999)).toMatch(/^SUB0999[A-Z]$/)
  })

  it('refuses punctuation, spaces inside, short numbers and two references at once', () => {
    for (const s of [
      'SUB-0142G',
      'SUB/0142G',
      'SUB 0142G',
      'SUB0142G.',
      'SUB142G',
      'SUB0142G SUB0143M',
      'SUB0142GSUB0142G',
      '',
    ]) {
      expect(parsePaymentReference(s), s).toBeNull()
    }
  })
})

describe('how messages say where to pay', () => {
  const bank = { bankName: 'Wema Bank', accountNumber: '0123456789', accountName: 'VGD' }
  const own = { bankName: 'Test Bank', accountNumber: '9930000737', accountName: 'VENTO/ADAEZE' }
  const base = {
    currency: 'NGN' as const,
    amount: '1000.50',
    reference: 'SUB0142G',
    missing: 'Details will follow.',
  }

  it('leaves the amount out when there is none to send', () => {
    expect(bankPayLine(bank, { ...base, amount: null })).toBe(
      'Pay to Wema Bank 0123456789 (VGD). Payment reference: SUB0142G.',
    )
  })

  it('names the currency and "foreign transfer" for a dollar sale', () => {
    expect(bankPayLine(bank, { ...base, currency: 'USD' })).toBe(
      'Pay $1,000.50 by foreign transfer to Wema Bank USD 0123456789 (VGD). Payment reference: SUB0142G.',
    )
    // Not twice when the bank's name already says it (review item 6).
    expect(
      bankPayLine({ ...bank, bankName: 'Wema Bank USD' }, { ...base, currency: 'USD' }),
    ).toContain('to Wema Bank USD 0123456789 (VGD)')
  })

  it('says only the own account when the company has no bank account', () => {
    const [line, ...more] = bankFirstPayLines({ ...base, bank: null, own })
    expect(more).toEqual([])
    expect(line).toMatch(/^Your own account for payments: Test Bank · 9930000737/)
    expect(line).not.toContain('Details will follow.')
  })

  it('says details will follow when there is neither account', () => {
    expect(bankFirstPayLines({ ...base, bank: null, own: null })).toEqual(['Details will follow.'])
  })
})
