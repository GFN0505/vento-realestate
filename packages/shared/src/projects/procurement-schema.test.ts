import { describe, expect, it } from 'vitest'
import { Decimal } from '../common/decimal'
import {
  aboveBoq,
  committedOnLine,
  leftOnLine,
  MAX_PO_LINES,
  poReference,
  poTotals,
  requestReference,
} from './procurement-catalog'
import {
  cancelPoInput,
  closePoInput,
  createPoInput,
  createRequestInput,
  listPosInput,
  poLineInput,
  poSuggestOutput,
} from './procurement-schema'

const ID = '0193a000-0000-7000-8000-000000000001'
const line = {
  phaseId: ID,
  description: 'Cement 42.5R',
  unit: 'bag',
  quantity: '2000',
  rate: '9800',
}

describe('purchase order money', () => {
  it('rounds each line half up at the kobo, then VAT on the subtotal, as Postgres round()', () => {
    // 12.345 × 18,333.33 = 226,324.95… ; 0.005 rounds up.
    expect(poTotals([{ quantity: '12.345', rate: '18333.33' }], '7.5000')).toEqual({
      subtotal: '226324.96',
      vatAmount: '16974.37',
      total: '243299.33',
    })
    expect(poTotals([{ quantity: '0.001', rate: '5.00' }], null)).toEqual({
      subtotal: '0.01',
      vatAmount: '0.00',
      total: '0.01',
    })
  })

  it('totals PO-0007 to the kobo: ₦19,600,000 + VAT ₦1,470,000', () => {
    expect(poTotals([{ quantity: '2000.000', rate: '9800.00' }], '7.5000')).toEqual({
      subtotal: '19600000.00',
      vatAmount: '1470000.00',
      total: '21070000.00',
    })
  })

  it('sums 100 lines exactly', () => {
    const lines = Array.from({ length: MAX_PO_LINES }, (_, i) => ({
      quantity: `${i + 1}.333`,
      rate: '1234.57',
    }))
    const expected = lines.reduce(
      (a, l) => a.plus(new Decimal(l.quantity).times(l.rate).toDecimalPlaces(2)),
      new Decimal(0),
    )
    expect(poTotals(lines, null).subtotal).toBe(expected.toFixed(2))
  })

  it('works out what’s left, what’s committed and how far above the BoQ', () => {
    expect(leftOnLine('2000.000', '1200.000')).toBe('800.000')
    expect(leftOnLine('10.000', '12.000')).toBe('0.000')
    expect(committedOnLine('2000.000', '1200.000', '9800.00')).toBe('7840000.00')
    expect(aboveBoq('9800.00', '8600.00')).toBe('1200.00')
    expect(aboveBoq('8000.00', '8600.00')).toBeNull()
    expect(aboveBoq('8000.00', null)).toBeNull()
  })

  it('numbers requests and POs', () => {
    expect(requestReference(12)).toBe('MR-0012')
    expect(poReference(7)).toBe('PO-0007')
    expect(poReference(12345)).toBe('PO-12345')
  })
})

describe('request and PO inputs', () => {
  it('takes a BoQ line or a typed one, and refuses an empty or too-long request', () => {
    expect(
      createRequestInput.safeParse({
        projectId: ID,
        neededBy: '2026-12-05',
        lines: [
          { boqItemId: ID, quantity: '2000' },
          { description: 'Binding wire', unit: 'roll', quantity: '20' },
        ],
      }).success,
    ).toBe(true)
    const empty = createRequestInput.safeParse({ projectId: ID, neededBy: '2026-12-05', lines: [] })
    expect(empty.error?.issues[0]?.message).toBe('Add at least one item')
  })

  it('refuses a quantity or rate of 0 and a line too large to store', () => {
    expect(poLineInput.safeParse({ ...line, quantity: '0' }).error?.issues[0]?.message).toBe(
      'Enter a quantity above 0',
    )
    expect(poLineInput.safeParse({ ...line, rate: '0' }).error?.issues[0]?.message).toBe(
      'Enter a rate above 0',
    )
    expect(
      poLineInput.safeParse({ ...line, quantity: '99999999999', rate: '999999999999' }).error
        ?.issues[0]?.message,
    ).toBe('Quantity × rate is too large. Check both.')
  })

  it('caps a PO at 100 lines, with the way out in the message', () => {
    const result = createPoInput.safeParse({
      projectId: ID,
      vendorId: ID,
      deliverBy: '2026-12-05',
      lines: Array.from({ length: MAX_PO_LINES + 1 }, () => line),
    })
    expect(result.error?.issues[0]?.message).toBe('A PO holds up to 100 lines. Raise another PO.')
  })

  it('asks why a PO is closed or cancelled, in 3–300 characters', () => {
    expect(closePoInput.safeParse({ id: ID, reason: 'no' }).error?.issues[0]?.message).toBe(
      'Say why, e.g. 10 torn bags not replaced',
    )
    expect(cancelPoInput.safeParse({ id: ID, reason: 'Vendor out of stock' }).success).toBe(true)
  })

  it('accepts the list chips and refuses an unknown one', () => {
    expect(listPosInput.parse({ status: 'waiting' }).status).toBe('waiting')
    expect(listPosInput.safeParse({ status: 'ordered' }).success).toBe(false)
  })
})

describe('poSuggestOutput', () => {
  const base = { lines: [], vendors: [], lastDeliverTo: null }

  it('carries the VAT rule’s rate as stored, or null without a rule', () => {
    expect(poSuggestOutput.parse({ ...base, vatRate: '7.5000' }).vatRate).toBe('7.5000')
    expect(poSuggestOutput.parse({ ...base, vatRate: null }).vatRate).toBeNull()
  })

  it('refuses a rate that isn’t the rule’s 4-decimal text', () => {
    expect(poSuggestOutput.safeParse({ ...base, vatRate: '7.5' }).success).toBe(false)
    expect(poSuggestOutput.safeParse(base).success).toBe(false)
  })
})
