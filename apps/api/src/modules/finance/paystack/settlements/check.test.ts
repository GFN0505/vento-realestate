import { Decimal } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { checkSettlement, type KnownPayment } from './check'

// The settlement check (Finance slice 13 plan §2 rule 4, §9 "Check"): Decimal only, to the kobo,
// in its fixed order (not_naira, unknown, differs, deducted, agrees).

const known = (reference: string, charged: string, fees: string | null, elsewhere = false) =>
  [reference, { reference, charged, fees, settledElsewhere: elsewhere }] as const

function check(o: {
  total: string
  lines: { reference: string; fees: string | null }[]
  known: (readonly [string, KnownPayment])[]
  currency?: string
  deductions?: string | null
  /** What reached the bank; by default the total less the deductions, as Paystack should pay. */
  paid?: string
}) {
  const deducted = new Decimal(o.total).minus(o.deductions ?? 0)
  return checkSettlement({
    currency: o.currency ?? 'NGN',
    totalAmount: o.total,
    effectiveAmount: o.paid ?? deducted.toFixed(2),
    deductions: o.deductions ?? null,
    lines: o.lines,
    known: new Map(o.known),
  })
}

describe('checkSettlement', () => {
  it('agrees when Paystack paid Σ (charged − fees) to the kobo', () => {
    const r = check({
      total: '2477167.00',
      lines: [
        { reference: 'a', fees: '2000.00' },
        { reference: 'b', fees: '0.10' },
      ],
      known: [known('a', '2479167.00', '2000.00'), known('b', '0.30', '0.10')],
    })
    // 2,479,167.00 − 2,000.00 + 0.30 − 0.10 = 2,477,167.20; Paystack's 2,477,167.00 is 0.20 short.
    expect(r).toMatchObject({ check: 'differs', expected: '2477167.20', difference: '-0.20' })
    const exact = check({
      total: '2477167.20',
      lines: [
        { reference: 'a', fees: '2000.00' },
        { reference: 'b', fees: '0.10' },
      ],
      known: [known('a', '2479167.00', '2000.00'), known('b', '0.30', '0.10')],
    })
    expect(exact).toMatchObject({ check: 'agrees', difference: '0.00', payments: 2, unknown: [] })
    expect(exact.fillFees.size).toBe(0)
  })

  it('differs by exactly what Paystack paid short (₦2,000)', () => {
    const r = check({
      total: '498000.00',
      lines: [{ reference: 'a', fees: '2000.00' }],
      known: [known('a', '502000.00', '2000.00')],
    })
    expect(r).toMatchObject({ check: 'differs', expected: '500000.00', difference: '-2000.00' })
  })

  it('counts a passed-on charge as part of what Paystack took, both signs', () => {
    // The buyer paid ₦2,000 more than the ₦500,000 credited; Paystack's fee was ₦1,500.
    const over = check({
      total: '500500.00',
      lines: [{ reference: 'a', fees: '1500.00' }],
      known: [known('a', '502000.00', '1500.00')],
    })
    expect(over).toMatchObject({ check: 'agrees', expected: '500500.00' })
    const under = check({
      total: '499000.00',
      lines: [{ reference: 'a', fees: '3000.00' }],
      known: [known('a', '502000.00', '3000.00')],
    })
    expect(under).toMatchObject({ check: 'agrees', expected: '499000.00' })
  })

  it('fills a fee Verify gave none from the settlement line, and counts it', () => {
    const r = check({
      total: '499700.00',
      lines: [{ reference: 'a', fees: '300.00' }],
      known: [known('a', '500000.00', null)],
    })
    expect(r).toMatchObject({ check: 'agrees', expected: '499700.00' })
    expect([...r.fillFees]).toEqual([['a', '300.00']])
  })

  it('a deduction Paystack took is flagged even when the total agrees', () => {
    const r = check({
      total: '499700.00',
      deductions: '2000.00',
      lines: [{ reference: 'a', fees: '300.00' }],
      known: [known('a', '500000.00', '300.00')],
    })
    // The deduction shows as the difference: what reached the bank less what was expected.
    expect(r).toMatchObject({ check: 'deducted', difference: '-2000.00' })
    expect(
      check({
        ...{ total: '499700.00', deductions: '0.00' },
        lines: [{ reference: 'a', fees: '300.00' }],
        known: [known('a', '500000.00', '300.00')],
      }).check,
    ).toBe('agrees')
  })

  it('differs when less reached the bank than the total and no deduction explains it', () => {
    const r = check({
      total: '499700.00',
      paid: '497700.00',
      lines: [{ reference: 'a', fees: '300.00' }],
      known: [known('a', '500000.00', '300.00')],
    })
    expect(r).toMatchObject({ check: 'differs', expected: '499700.00', difference: '-2000.00' })
    // A deduction that explains only part of it still differs.
    const part = check({
      total: '499700.00',
      deductions: '500.00',
      paid: '497700.00',
      lines: [{ reference: 'a', fees: '300.00' }],
      known: [known('a', '500000.00', '300.00')],
    })
    expect(part.check).toBe('differs')
  })

  it('is not_naira first, then unknown, whatever the sums', () => {
    expect(
      check({ currency: 'USD', total: '1.00', lines: [{ reference: 'x', fees: null }], known: [] })
        .check,
    ).toBe('not_naira')
    const r = check({
      total: '499700.00',
      lines: [
        { reference: 'a', fees: '300.00' },
        { reference: 'x', fees: '10.00' },
      ],
      known: [known('a', '500000.00', '300.00')],
    })
    expect(r).toMatchObject({ check: 'unknown', unknown: ['x'], payments: 2 })
  })

  it('differs when a payment was already paid out by another settlement, never counting it', () => {
    const r = check({
      total: '499700.00',
      lines: [
        { reference: 'a', fees: '300.00' },
        { reference: 'b', fees: '300.00' },
      ],
      known: [known('a', '500000.00', '300.00'), known('b', '100000.00', '300.00', true)],
    })
    expect(r).toMatchObject({ check: 'differs', expected: '499700.00', difference: '0.00' })
  })
})
