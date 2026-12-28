import { describe, expect, it } from 'vitest'
import { Decimal } from '../common/decimal'
import {
  availableOf,
  billLineAmount,
  billLineVat,
  billLineWht,
  billTotals,
  clearedValue,
  type DeliveryLine,
  invoiceKey,
  takeFromDeliveries,
  whtPrefill,
  whtRuleCode,
} from './bills-maths'

const delivery = (
  id: string,
  receivedOn: string,
  available: string,
  more: Partial<DeliveryLine> = {},
): DeliveryLine => ({ id, receivedOn, order: 0, reversed: false, available, ...more })

describe('billLineAmount and billLineVat', () => {
  it('bills 2,000 bags at ₦9,800 as ₦19,600,000.00 with VAT ₦1,470,000.00', () => {
    const amount = billLineAmount('2000.000', '9800.00')
    expect(amount).toBe('19600000.00')
    expect(billLineVat(amount, '7.5000')).toBe('1470000.00')
  })

  it('rounds half a kobo up, once', () => {
    expect(billLineAmount('0.500', '0.01')).toBe('0.01')
    expect(billLineVat('0.07', '7.5')).toBe('0.01')
    expect(billLineVat('0.06', '7.5')).toBe('0.00')
  })

  it('takes a 3-decimal quantity', () => {
    expect(billLineAmount('12.125', '3333.33')).toBe('40416.63')
  })

  it('throws past numeric(14,2) instead of storing a wrong figure', () => {
    expect(() => billLineAmount('99999999999.000', '99999.99')).toThrow(RangeError)
  })
})

describe('billTotals', () => {
  const lines = [{ amount: '19600000.00', vat: '1470000.00' }]

  it('agrees when the invoice says what the lines say', () => {
    expect(billTotals(lines, '21070000.00')).toEqual({
      subtotal: '19600000.00',
      vat: '1470000.00',
      lines: '21070000.00',
      rounding: '0.00',
      total: '21070000.00',
      agrees: true,
    })
  })

  it('posts ₦0.40 above the lines as rounding +0.40', () => {
    expect(billTotals(lines, '21070000.40')).toMatchObject({
      rounding: '0.40',
      total: '21070000.40',
      agrees: true,
    })
  })

  it('posts ₦0.40 below the lines as rounding −0.40', () => {
    expect(billTotals(lines, '21069999.60')).toMatchObject({
      rounding: '-0.40',
      total: '21069999.60',
      agrees: true,
    })
  })

  it('takes ₦0.99 as rounding and refuses exactly ₦1.00', () => {
    expect(billTotals(lines, '21070000.99').agrees).toBe(true)
    expect(billTotals(lines, '21070001.00').agrees).toBe(false)
    expect(billTotals(lines, '21069999.00').agrees).toBe(false)
  })

  it('totals several lines exactly', () => {
    const many = [
      { amount: '0.10', vat: '0.01' },
      { amount: '0.20', vat: '0.02' },
    ]
    expect(billTotals(many, '0.33')).toMatchObject({ subtotal: '0.30', vat: '0.03', agrees: true })
  })
})

describe('takeFromDeliveries', () => {
  const grn3 = delivery('grn-3', '2026-12-03', '1200.000')
  const grn4 = delivery('grn-4', '2026-12-05', '800.000')

  it('takes from the oldest delivery first', () => {
    expect(takeFromDeliveries('1000.000', [grn4, grn3])).toEqual([
      { deliveryLineId: 'grn-3', quantity: '1000.000' },
    ])
  })

  it('runs across two deliveries', () => {
    expect(takeFromDeliveries('2000.000', [grn4, grn3])).toEqual([
      { deliveryLineId: 'grn-3', quantity: '1200.000' },
      { deliveryLineId: 'grn-4', quantity: '800.000' },
    ])
  })

  it('skips a reversed delivery', () => {
    const reversed = delivery('grn-2', '2026-12-01', '500.000', { reversed: true })
    expect(takeFromDeliveries('100.000', [reversed, grn3])).toEqual([
      { deliveryLineId: 'grn-3', quantity: '100.000' },
    ])
  })

  it('takes exactly what is available, and refuses a kobo-sized bit more', () => {
    expect(takeFromDeliveries('2000.000', [grn3, grn4])).not.toBeNull()
    expect(takeFromDeliveries('2000.001', [grn3, grn4])).toBeNull()
  })

  it('breaks a tie on one day by the order the deliveries were recorded', () => {
    const a = delivery('a', '2026-12-03', '1.000', { order: 2 })
    const b = delivery('b', '2026-12-03', '1.000', { order: 1 })
    expect(takeFromDeliveries('1.000', [a, b])).toEqual([
      { deliveryLineId: 'b', quantity: '1.000' },
    ])
  })

  it('counts what is available on live deliveries only', () => {
    const reversed = delivery('r', '2026-12-01', '9.000', { reversed: true })
    expect(availableOf([grn3, grn4, reversed])).toBe('2000.000')
  })
})

describe('clearedValue', () => {
  const kobo = { quantityAccepted: '3.000', rate: '3333.33', value: '9999.99' }

  it('clears ₦5,000.00 then the exact ₦4,999.99 remainder when billed 1.5 + 1.5', () => {
    const first = clearedValue({ quantity: '1.500' }, kobo, { quantity: '0', cleared: '0' })
    expect(first).toBe('5000.00')
    const second = clearedValue({ quantity: '1.500' }, kobo, { quantity: '1.500', cleared: first })
    expect(second).toBe('4999.99')
  })

  it('clears the stored value on a single full bill even when round(qty × rate) differs', () => {
    const odd = { quantityAccepted: '3.000', rate: '3333.33', value: '9999.98' }
    expect(clearedValue({ quantity: '3.000' }, odd, { quantity: '0', cleared: '0' })).toBe(
      '9999.98',
    )
  })

  it('clears GRN-0003 at its received value per part', () => {
    const grn = { quantityAccepted: '1200.000', rate: '9800.00', value: '11760000.00' }
    expect(clearedValue({ quantity: '1000.000' }, grn, { quantity: '0', cleared: '0' })).toBe(
      '9800000.00',
    )
    expect(
      clearedValue({ quantity: '200.000' }, grn, { quantity: '1000.000', cleared: '9800000.00' }),
    ).toBe('1960000.00')
  })

  it('never clears more than is left, however small the parts', () => {
    const tiny = { quantityAccepted: '3.000', rate: '0.01', value: '0.03' }
    let cleared = new Decimal(0)
    let taken = new Decimal(0)
    for (let part = 0; part < 6; part++) {
      const already = { quantity: taken.toFixed(3), cleared: cleared.toFixed(2) }
      cleared = cleared.plus(clearedValue({ quantity: '0.500' }, tiny, already))
      taken = taken.plus('0.500')
    }
    expect(cleared.toFixed(2)).toBe('0.03')
  })
})

describe('whtPrefill', () => {
  const vendor = { roles: ['vendor' as const], trades: ['cement_blocks' as const] }
  const contractor = {
    roles: ['vendor' as const, 'contractor' as const],
    trades: ['roofing' as const],
  }
  const plant = { roles: ['vendor' as const], trades: ['plant_hire' as const] }

  it('follows a PO line’s kind', () => {
    expect(whtPrefill({ kind: 'po', poLineKind: 'goods' }, contractor)).toBe('supply_goods')
    expect(whtPrefill({ kind: 'po', poLineKind: 'work' }, vendor)).toBe('building_construction')
  })

  it('follows the vendor on a free line', () => {
    expect(whtPrefill({ kind: 'project' }, contractor)).toBe('building_construction')
    expect(whtPrefill({ kind: 'account' }, plant)).toBe('rent')
    expect(whtPrefill({ kind: 'account' }, vendor)).toBe('supply_goods')
    expect(whtPrefill({ kind: 'old_books' }, contractor)).toBe('building_construction')
  })
})

describe('whtRuleCode', () => {
  it('names the rule by category and residency, and none for None', () => {
    expect(whtRuleCode('supply_goods', true)).toBe('wht.supply_goods.resident')
    expect(whtRuleCode('rent', false)).toBe('wht.rent.non_resident')
    expect(whtRuleCode('none', true)).toBeNull()
  })
})

describe('invoiceKey', () => {
  it('compares invoice numbers without case, spaces, dashes, slashes or dots', () => {
    const keys = ['BUA-INV-55821', 'bua inv 55821', 'BUA/INV/55821', 'bua.inv.55821'].map(
      invoiceKey,
    )
    expect(new Set(keys)).toEqual(new Set(['BUAINV55821']))
  })

  it('drops the no-break and zero-width characters a PDF copy brings', () => {
    for (const c of ['\u00a0', '\u2007', '\u202f', '\u200b', '\u200c', '\u200d', '\ufeff']) {
      expect(invoiceKey(`AO${c}55821`), c.codePointAt(0)?.toString(16)).toBe('AO55821')
    }
  })

  it('upper cases ASCII letters only, as the database does in any locale', () => {
    expect(invoiceKey('inv-ä1')).toBe('INVä1')
    // Other spaces aren't in the set: they stay, in both places.
    expect(invoiceKey('A\u2003B')).toBe('A\u2003B')
  })
})

describe('billLineWht', () => {
  it('rounds amount × rate × multiplier ÷ 100 half up once', () => {
    expect(billLineWht('19600000.00', '2')).toBe('392000.00')
    expect(billLineWht('19600000.00', '2', '2')).toBe('784000.00')
    // ₦10.10 at 5% is ₦0.505: half up to ₦0.51, never banker's ₦0.50.
    expect(billLineWht('10.10', '5')).toBe('0.51')
    expect(billLineWht('0.00', '10')).toBe('0.00')
  })
})
