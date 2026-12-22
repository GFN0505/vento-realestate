import { describe, expect, it } from 'vitest'
import { Decimal } from '../common/decimal'
import {
  EXPIRY_WARNING_DAYS,
  fromMilli,
  GOODS_BACK_DAYS,
  GOODS_QUEUED_BACK_DAYS,
  grnReference,
  hasHistory,
  leftOnLine,
  overReceiptMessage,
  poTotals,
  priceWords,
  receivedOnWindow,
  registrationBodyName,
  registrationState,
  SCORECARD_MIN_POS,
  scoreWords,
  toMilli,
} from './procurement-catalog'

// Dates are passed in, never read from the clock: these hold at any hour in Lagos.
const TODAY = '2026-12-02'

describe('registration state', () => {
  it('is expiring from 30 days before expiry up to and including the expiry day', () => {
    expect(EXPIRY_WARNING_DAYS).toBe(30)
    expect(registrationState('2027-01-02', TODAY)).toBe('valid')
    expect(registrationState('2027-01-01', TODAY)).toBe('expiring')
    expect(registrationState('2026-12-12', TODAY)).toBe('expiring')
    expect(registrationState(TODAY, TODAY)).toBe('expiring')
  })

  it('is expired from the day after its expiry date', () => {
    expect(registrationState('2026-12-01', TODAY)).toBe('expired')
    expect(registrationState('2026-10-03', TODAY)).toBe('expired')
  })

  it('crosses month and year ends by calendar day', () => {
    expect(registrationState('2027-01-31', '2027-01-01')).toBe('expiring')
    expect(registrationState('2026-12-31', '2027-01-01')).toBe('expired')
  })
})

describe('registration body name', () => {
  it('reads the named bodies in capitals and an Other body by its own name', () => {
    expect(registrationBodyName('corbon', null)).toBe('CORBON')
    expect(registrationBodyName('other', 'NIOB')).toBe('NIOB')
    expect(registrationBodyName('other', null)).toBe('Other')
  })
})

describe('scorecard words', () => {
  const card = (basedOn: number) => ({
    basedOn,
    onTimePercent: '91.7',
    priceVsLibraryPercent: '3.1',
    acceptedPercent: '99.5',
  })

  it(`says "Not enough history" under ${SCORECARD_MIN_POS} POs`, () => {
    expect(hasHistory(card(2))).toBe(false)
    expect(scoreWords(card(0))).toBe('Not enough history')
    expect(scoreWords(card(2))).toBe('Not enough history')
  })

  it('shows on time to the whole percent and how many POs it is based on', () => {
    expect(scoreWords(card(3))).toBe('On time 92% · 3 POs')
    expect(scoreWords({ ...card(4), onTimePercent: null })).toBe('Based on 4 POs')
  })

  it('reads the price against the library with its sign', () => {
    expect(priceWords('3.1')).toBe('+3.1% vs library')
    expect(priceWords('-2.04')).toBe('−2.0% vs library')
    expect(priceWords('0.0')).toBe('Same as library')
  })
})

describe('PO totals', () => {
  it('adds VAT at the rule rate on the subtotal: the golden thread PO-0007', () => {
    expect(poTotals([{ quantity: '2000', rate: '9800' }], '7.5000')).toEqual({
      subtotal: '19600000.00',
      vatAmount: '1470000.00',
      total: '21070000.00',
    })
  })

  it('charges no VAT for a vendor that is not VAT registered', () => {
    expect(poTotals([{ quantity: '12.5', rate: '1000.00' }], null)).toEqual({
      subtotal: '12500.00',
      vatAmount: '0.00',
      total: '12500.00',
    })
  })

  it('rounds each line, then VAT, half up at the kobo as Postgres round(…, 2) does', () => {
    // 0.333 × 0.10 = 0.0333 → 0.03; 0.003 × 5 = 0.015 → 0.02; subtotal 0.05; VAT 0.00375 → 0.00.
    expect(poTotals([{ quantity: '0.333', rate: '0.10' }], '7.5')).toMatchObject({
      subtotal: '0.03',
      vatAmount: '0.00',
    })
    expect(poTotals([{ quantity: '0.003', rate: '5.00' }], '7.5').subtotal).toBe('0.02')
    // 2.00 × 7.5% = 0.15 exactly; 0.20 × 7.5% = 0.015 → 0.02 (half up, not to even).
    expect(poTotals([{ quantity: '1', rate: '0.20' }], '7.5').vatAmount).toBe('0.02')
  })

  it('sums 100 lines exactly, with no floating-point drift', () => {
    const lines = Array.from({ length: 100 }, () => ({ quantity: '0.1', rate: '0.10' }))
    // Each line is 0.01; a float sum of 0.1 × 0.1 a hundred times is not 1.
    expect(poTotals(lines, null).subtotal).toBe('1.00')
  })
})

describe('what’s left on a PO line, in whole thousandths', () => {
  const samples: [string, string][] = [
    ['2000.000', '1200.000'],
    ['12.5', '0.125'],
    ['0.003', '0.001'],
    ['99999999999.999', '0.001'],
    ['18400', '18399.999'],
    ['1.000', '1.000'],
    ['5', '7.25'],
  ]

  it('equals Decimal on every sample, never below 0', () => {
    for (const [quantity, accepted] of samples) {
      const exact = Decimal.max(new Decimal(quantity).minus(accepted), 0).toFixed(3)
      expect(leftOnLine(quantity, accepted)).toBe(exact)
    }
  })

  it('reads and writes 3-decimal text without floats', () => {
    expect(toMilli('12.5')).toBe(12500)
    expect(toMilli('0.001')).toBe(1)
    expect(toMilli('-3.25')).toBe(-3250)
    expect(fromMilli(12500)).toBe('12.500')
    expect(fromMilli(-1)).toBe('-0.001')
    expect(() => toMilli('1.2345')).toThrow()
  })
})

describe('goods received', () => {
  it('numbers receipts GRN-0001', () => {
    expect(grnReference(3)).toBe('GRN-0003')
    expect(grnReference(12345)).toBe('GRN-12345')
  })

  it('names the line and what’s left when more is received than ordered', () => {
    expect(
      overReceiptMessage({ description: 'Cement 42.5R', unit: 'bag' }, '400.000', 'PO-0007'),
    ).toBe('Only 400 bags are left on PO-0007 for Cement 42.5R. Raise another PO for the extra.')
    expect(overReceiptMessage({ description: 'Sand', unit: 'tonne' }, '1250.500', 'PO-0008')).toBe(
      'Only 1,250.5 tonnes are left on PO-0008 for Sand. Raise another PO for the extra.',
    )
    expect(overReceiptMessage({ description: 'Sand', unit: 'tonne' }, '1.000', 'PO-0008')).toBe(
      'Only 1 tonne is left on PO-0008 for Sand. Raise another PO for the extra.',
    )
  })

  it('lets a delivery be dated back 7 days, 30 when it waited offline, never before approval', () => {
    expect(GOODS_BACK_DAYS).toBe(7)
    expect(GOODS_QUEUED_BACK_DAYS).toBe(30)
    expect(receivedOnWindow(TODAY, false, '2026-10-01')).toEqual({
      from: '2026-11-25',
      to: TODAY,
    })
    expect(receivedOnWindow(TODAY, true, '2026-10-01')).toEqual({ from: '2026-11-02', to: TODAY })
    expect(receivedOnWindow(TODAY, true, '2026-11-30')).toEqual({ from: '2026-11-30', to: TODAY })
  })
})
