import { describe, expect, it } from 'vitest'
import {
  EXPIRY_WARNING_DAYS,
  hasHistory,
  poTotals,
  priceWords,
  registrationBodyName,
  registrationState,
  SCORECARD_MIN_POS,
  scoreWords,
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
