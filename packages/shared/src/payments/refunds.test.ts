import { describe, expect, it } from 'vitest'
import { keptByTerms, refundQuote, refundStatus } from './refunds'
import { keepPercent, keptOverride, recordRefundPaymentInput, refundTerms } from './refunds-schema'
import { fxRate } from './schedule-schema'

// The refund quote (Sales slice 7 plan §8): the spec's example, the half-up edge at the kobo, and
// 10,000 seeded cases checked again in integer kobo (BigInt), independently of decimal.js, the
// way Postgres `round(received * percent / 100, 2)` works for positives.

/** mulberry32: the same "random" cases every run. */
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
const text = (kobo: bigint) => `${kobo / 100n}.${String(kobo % 100n).padStart(2, '0')}`
const kobo = (amount: string) => BigInt(amount.replace('.', ''))

describe('refundQuote', () => {
  it('reads the spec: received ₦28,000,000.00 · 15% kept ₦4,200,000.00 · refund due ₦23,800,000.00', () => {
    expect(refundQuote({ received: '28000000.00', termsPercent: '15', clause: '9.2' })).toEqual({
      received: '28000000.00',
      termsPercent: '15.00',
      clause: '9.2',
      kept: '4200000.00',
      due: '23800000.00',
      termsKept: '4200000.00',
      changeReason: null,
    })
  })

  it('rounds half up at the kobo', () => {
    // 0.05 × 10% = 0.005 → 0.01; 0.04 × 12.5% = 0.005 → 0.01; 0.03 × 12.5% = 0.00375 → 0.00.
    expect(keptByTerms('0.05', '10')).toBe('0.01')
    expect(keptByTerms('0.04', '12.5')).toBe('0.01')
    expect(keptByTerms('0.03', '12.5')).toBe('0.00')
    expect(keptByTerms('1234567.89', '33.33')).toBe('411481.48')
  })

  it('takes a changed deduction from 0 to everything received, never outside it', () => {
    const base = { received: '1000.00', termsPercent: '10', clause: null }
    expect(
      refundQuote({ ...base, keptOverride: { amount: '0.00', reason: 'Goodwill' } }),
    ).toMatchObject({
      kept: '0.00',
      due: '1000.00',
      termsKept: '100.00',
      changeReason: 'Goodwill',
    })
    expect(refundQuote({ ...base, keptOverride: { amount: '1000.00', reason: 'All' } }).due).toBe(
      '0.00',
    )
    expect(() =>
      refundQuote({ ...base, keptOverride: { amount: '1000.01', reason: 'x' } }),
    ).toThrow(RangeError)
  })

  it('10,000 seeded cases: kept + due = received, both at least 0, kept half up to the kobo', () => {
    const rng = seeded(20261215)
    for (let i = 0; i < 10_000; i++) {
      const digits = int(rng, 1, 12)
      const received =
        ((BigInt(int(rng, 1, 999_999)) * BigInt(int(rng, 1, 999_999))) % 10n ** BigInt(digits)) + 1n
      const bp = int(rng, 0, 10_000)
      const percent = `${Math.floor(bp / 100)}.${String(bp % 100).padStart(2, '0')}`
      const q = refundQuote({ received: text(received), termsPercent: percent, clause: null })
      // received × bp ÷ 10,000, half up (positives only).
      const expected = (received * BigInt(bp) * 2n + 10_000n) / 20_000n
      expect(kobo(q.kept)).toBe(expected)
      expect(kobo(q.kept) + kobo(q.due)).toBe(received)
      expect(kobo(q.due) >= 0n && kobo(q.kept) >= 0n).toBe(true)
    }
  })
})

describe('refundStatus', () => {
  it('is due, part paid, then paid', () => {
    expect(refundStatus('100.00', '0.00')).toBe('due')
    expect(refundStatus('100.00', '0.01')).toBe('part_paid')
    expect(refundStatus('100.00', '100.00')).toBe('paid')
  })
})

describe('refund inputs', () => {
  it('takes percents 0–100 with two decimals and refuses 100.01', () => {
    expect(keepPercent.parse('12.5')).toBe('12.50')
    expect(keepPercent.parse('0')).toBe('0.00')
    expect(keepPercent.safeParse('100.01').success).toBe(false)
    expect(keepPercent.safeParse('-1').success).toBe(false)
    expect(keepPercent.safeParse('10.123').success).toBe(false)
  })

  it('keeps a clause up to 20 characters; empty means none', () => {
    const terms = (clause: string) =>
      refundTerms.safeParse({ onCancel: { percent: '10', clause }, onDefault: { percent: '15' } })
    expect(terms('9.1').data?.onCancel.clause).toBe('9.1')
    expect(terms('').data?.onCancel.clause).toBeNull()
    expect(terms('x'.repeat(21)).success).toBe(false)
  })

  it('a changed deduction needs a reason', () => {
    expect(keptOverride.safeParse({ amount: '1000', reason: 'ok' }).success).toBe(false)
    expect(keptOverride.parse({ amount: '1000', reason: 'Goodwill' }).amount).toBe('1000.00')
  })

  it('a refund payment is above zero and carries the sheet’s key', () => {
    const base = {
      refundId: '019b0000-0000-7000-8000-000000000001',
      paidOn: '2026-12-15',
      collectionAccountId: '019b0000-0000-7000-8000-000000000002',
      requestKey: '019b0000-0000-7000-8000-000000000003',
    }
    expect(recordRefundPaymentInput.safeParse({ ...base, amount: '0' }).success).toBe(false)
    expect(recordRefundPaymentInput.parse({ ...base, amount: '13800000' }).amount).toBe(
      '13800000.00',
    )
    expect(
      recordRefundPaymentInput.safeParse({ ...base, amount: '1', requestKey: undefined }).success,
    ).toBe(false)
  })
})

describe('refund terms: a blank share', () => {
  it('is refused with a message, never thrown', () => {
    const blank = { percent: '', clause: null }
    const ok = { percent: '10', clause: null }
    expect(() => refundTerms.safeParse({ onCancel: blank, onDefault: ok })).not.toThrow()
    expect(refundTerms.safeParse({ onCancel: ok, onDefault: blank }).success).toBe(false)
    expect(keepPercent.safeParse('   ').success).toBe(false)
  })
})

describe('an FX rate left blank', () => {
  it('is refused with the rate message, never thrown', () => {
    const r = fxRate.safeParse('')
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.message).toBe('Enter the rate, like 1960 or 1960.25')
  })
})
