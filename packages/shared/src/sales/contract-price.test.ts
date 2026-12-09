import { describe, expect, it } from 'vitest'
import {
  contractPrice,
  discountAmount,
  discountPercentOf,
  foreignAmount,
  offerValidUntil,
  reservationEndsWords,
  withinDiscountLimit,
} from './contract-price'

// Sales plan §12 *Shared*: the price lines of a subscription, worked examples from the spec and
// the golden thread, then a seeded property test against integer kobo (BigInt), independent of
// decimal.js.

describe('discountAmount', () => {
  it('is zero without a discount', () => {
    expect(discountAmount('85000000.00', null)).toBe('0.00')
  })

  it('turns 7% of ₦72,000,000 into ₦5,040,000', () => {
    expect(discountAmount('72000000.00', { kind: 'percent', value: '7' })).toBe('5040000.00')
  })

  it('rounds a percentage to the whole naira, half up', () => {
    // 2.5% of 85,000,050 = 2,125,001.25 → 2,125,001; 0.5% of 1,000,100 = 5,000.50 → 5,001.
    expect(discountAmount('85000050.00', { kind: 'percent', value: '2.5' })).toBe('2125001.00')
    expect(discountAmount('1000100.00', { kind: 'percent', value: '0.5' })).toBe('5001.00')
  })

  it('keeps a typed amount as given, kobo included', () => {
    expect(discountAmount('85000000.00', { kind: 'amount', value: '1250000.5' })).toBe('1250000.50')
  })
})

describe('withinDiscountLimit', () => {
  it('passes exactly at the limit and fails a kobo above it', () => {
    expect(withinDiscountLimit('72000000.00', '3600000.00', '5.00')).toBe(true)
    expect(withinDiscountLimit('72000000.00', '3600000.01', '5.00')).toBe(false)
  })

  it('treats 5.01% as above a 5% limit', () => {
    const d = discountAmount('72000000.00', { kind: 'percent', value: '5.01' })
    expect(withinDiscountLimit('72000000.00', d, '5.00')).toBe(false)
  })

  it('refuses every discount at a 0% limit', () => {
    expect(withinDiscountLimit('72000000.00', '1.00', '0.00')).toBe(false)
    expect(withinDiscountLimit('72000000.00', '0.00', '0.00')).toBe(true)
  })
})

describe('contractPrice', () => {
  it('is the list price with no discount and no plan change', () => {
    expect(
      contractPrice({ listPrice: '85000000.00', discountAmount: '0.00', planChangePercent: '0' }),
    ).toEqual({
      listPrice: '85000000.00',
      discountAmount: '0.00',
      afterDiscount: '85000000.00',
      planChangePercent: '0.00',
      planChangeAmount: '0.00',
      contractPriceNgn: '85000000.00',
    })
  })

  it('applies +12% to ₦79,560,000 after the discount', () => {
    const lines = contractPrice({
      listPrice: '85000000.00',
      discountAmount: '5440000.00',
      planChangePercent: '12.00',
    })
    expect(lines.afterDiscount).toBe('79560000.00')
    expect(lines.planChangeAmount).toBe('9547200.00')
    expect(lines.contractPriceNgn).toBe('89107200.00')
  })

  it('takes 5% off an outright plan', () => {
    const lines = contractPrice({
      listPrice: '72000000.00',
      discountAmount: '0.00',
      planChangePercent: '-5.00',
    })
    expect(lines.planChangeAmount).toBe('-3600000.00')
    expect(lines.contractPriceNgn).toBe('68400000.00')
  })

  it('rounds a negative change half away from zero (−₦500.50 → −₦501)', () => {
    // 10,010 × −5% = −500.50.
    const lines = contractPrice({
      listPrice: '10010.00',
      discountAmount: '0.00',
      planChangePercent: '-5',
    })
    expect(lines.planChangeAmount).toBe('-501.00')
    expect(lines.contractPriceNgn).toBe('9509.00')
  })
})

describe('foreignAmount', () => {
  it('fixes ₦82,320,000 at ₦1,960/£ as £42,000.00', () => {
    expect(foreignAmount('82320000.00', '1960.000000')).toBe('42000.00')
  })

  it('rounds to the cent, half up', () => {
    // 100 ÷ 3 = 33.333… → 33.33; 1 ÷ 8 = 0.125 → 0.13.
    expect(foreignAmount('100.00', '3')).toBe('33.33')
    expect(foreignAmount('1.00', '8')).toBe('0.13')
  })
})

describe('offerValidUntil', () => {
  it('counts the offer days across a month end', () => {
    expect(offerValidUntil('2026-12-28', 7)).toBe('2027-01-04')
    expect(offerValidUntil('2027-02-25', 7)).toBe('2027-03-04')
  })
})

describe('reservationEndsWords', () => {
  const now = new Date('2026-12-08T10:00:00Z')
  it('reads in minutes, hours, days, or as ended', () => {
    expect(reservationEndsWords(new Date('2026-12-08T10:15:00Z'), now)).toBe('ends in 15 min')
    expect(reservationEndsWords(new Date('2026-12-09T17:00:00Z'), now)).toBe('ends in 31 h')
    expect(reservationEndsWords(new Date('2026-12-11T10:00:00Z'), now)).toBe('ends in 3 days')
    expect(reservationEndsWords(new Date('2026-12-08T09:59:00Z'), now)).toBe('Hold ended')
  })
})

describe('discountPercentOf', () => {
  it('reads ₦5,040,000 of ₦72,000,000 as 7.00', () => {
    expect(discountPercentOf('72000000.00', '5040000.00')).toBe('7.00')
  })
})

// Property test: 10,000 seeded cases in integer kobo, independent of decimal.js.

function seeded(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const int = (rng: () => number, min: number, max: number) =>
  min + Math.floor(rng() * (max - min + 1))
const text = (k: bigint) => {
  const sign = k < 0n ? '-' : ''
  const a = k < 0n ? -k : k
  return `${sign}${a / 100n}.${String(a % 100n).padStart(2, '0')}`
}
/** n ÷ d rounded half away from zero, for d > 0. */
const divHalfAway = (n: bigint, d: bigint) => {
  const sign = n < 0n ? -1n : 1n
  const a = n < 0n ? -n : n
  return sign * ((2n * a + d) / (2n * d))
}

describe('price lines in kobo (10,000 seeded cases)', () => {
  it('match an independent integer working', () => {
    const rng = seeded(20261208)
    for (let i = 0; i < 10_000; i++) {
      const listKobo = BigInt(int(rng, 1, 999_999)) * 10n ** BigInt(int(rng, 2, 7)) + 100n
      const discountBp = int(rng, 0, 2_000) // 0–20.00%
      const changeBp = int(rng, -2_000, 3_000) // −20% to +30%
      const list = text(listKobo)
      // Discount: list × bp ÷ 10,000, to the whole naira (100 kobo).
      const discountKobo = divHalfAway(listKobo * BigInt(discountBp), 1_000_000n) * 100n
      const after = listKobo - discountKobo
      const changeKobo = divHalfAway(after * BigInt(changeBp), 1_000_000n) * 100n
      const pct = (bp: number) =>
        `${bp < 0 ? '-' : ''}${Math.floor(Math.abs(bp) / 100)}.${String(Math.abs(bp) % 100).padStart(2, '0')}`
      const discount = discountAmount(list, { kind: 'percent', value: pct(discountBp) })
      expect(discount).toBe(text(discountKobo))
      const lines = contractPrice({
        listPrice: list,
        discountAmount: discount,
        planChangePercent: pct(changeBp),
      })
      expect(lines.planChangeAmount).toBe(text(changeKobo))
      expect(lines.contractPriceNgn).toBe(text(after + changeKobo))
      // Foreign: rate with up to 6 dp; price = NGN ÷ rate half up to the cent.
      const rateMicro = BigInt(int(rng, 1_000_000, 2_500_000_000)) // 1.000000–2,500.000000
      const ngnKobo = after + changeKobo
      const expected = divHalfAway(ngnKobo * 1_000_000n, rateMicro)
      const rate = `${rateMicro / 1_000_000n}.${String(rateMicro % 1_000_000n).padStart(6, '0')}`
      expect(foreignAmount(text(ngnKobo), rate)).toBe(text(expected))
    }
  })
})
