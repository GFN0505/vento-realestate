import { describe, expect, it } from 'vitest'
import {
  chargeAmount,
  currentList,
  type DatedList,
  listPhase,
  percentText,
  priceChangePercent,
  raiseBy,
} from './prices'

describe('raiseBy', () => {
  it('raises the seed prices by 8% to the nearest ₦1,000,000', () => {
    expect(raiseBy('85000000.00', '8', '1000000.00')).toBe('92000000.00')
    expect(raiseBy('98000000.00', '8', '1000000.00')).toBe('106000000.00')
    expect(raiseBy('90000000.00', '8', '1000000.00')).toBe('97000000.00')
  })

  it('rounds half up at exactly ₦500,000', () => {
    // 84,500,000 + 0% → exactly halfway between 84m and 85m.
    expect(raiseBy('84500000.00', '0', '1000000.00')).toBe('85000000.00')
    expect(raiseBy('84499999.99', '0', '1000000.00')).toBe('84000000.00')
  })

  it('leaves the price at 0% without rounding, and rounds to ₦100,000', () => {
    expect(raiseBy('82320000.00', '0', null)).toBe('82320000.00')
    expect(raiseBy('82320000.00', '5', '100000.00')).toBe('86400000.00')
  })

  it('never goes through a float (0.1 + 0.2 stays exact)', () => {
    expect(raiseBy('0.10', '200', null)).toBe('0.30')
    expect(raiseBy('1000000.00', '7.35', null)).toBe('1073500.00')
  })
})

describe('chargeAmount', () => {
  it('takes 5% of ₦85,000,000 as ₦4,250,000.00', () => {
    const fee = { basis: 'percent', amount: null, percent: '5.0000' } as const
    expect(chargeAmount(fee, '85000000.00')).toBe('4250000.00')
  })

  it('keeps a fixed charge whatever the price', () => {
    const fee = { basis: 'fixed', amount: '1500000.00', percent: null } as const
    expect(chargeAmount(fee, '85000000.00')).toBe('1500000.00')
  })
})

const list = (id: string, effectiveFrom: string, status: DatedList['status'] = 'approved') => ({
  id,
  effectiveFrom,
  status,
})

describe('listPhase and currentList', () => {
  const phase2 = list('a', '2026-11-01')
  const phase3 = list('b', '2027-02-01')
  const phase1 = list('c', '2026-06-01')
  const draft = list('d', '2026-12-01', 'draft')
  const all = [phase1, phase2, phase3, draft]

  it('reads current, scheduled and superseded around today', () => {
    const today = '2026-12-07'
    expect(currentList(all, today)?.id).toBe('a')
    expect(listPhase(phase2, all, today)).toBe('current')
    expect(listPhase(phase3, all, today)).toBe('scheduled')
    expect(listPhase(phase1, all, today)).toBe('superseded')
    expect(listPhase(draft, all, today)).toBeNull()
  })

  it('lets the latest date on or before today win, and a list dated today is current', () => {
    expect(currentList(all, '2027-02-01')?.id).toBe('b')
    expect(listPhase(phase2, all, '2027-02-01')).toBe('superseded')
    expect(currentList(all, '2026-11-01')?.id).toBe('a')
  })

  it('has no current list before the first, or without an approved one', () => {
    expect(currentList(all, '2026-05-31')).toBeNull()
    expect(currentList([draft], '2027-01-01')).toBeNull()
    expect(currentList([], '2027-01-01')).toBeNull()
  })
})

describe('priceChangePercent', () => {
  it('reads +8.2% from ₦85m to ₦92m, and new without a price before', () => {
    expect(priceChangePercent('85000000.00', '92000000.00')).toBe('+8.2%')
    expect(priceChangePercent(null, '92000000.00')).toBe('new')
  })

  it('reads a fall and no change', () => {
    expect(priceChangePercent('100000000.00', '96500000.00')).toBe('-3.5%')
    expect(priceChangePercent('85000000.00', '85000000.00')).toBe('0.0%')
  })

  it('writes a stored percent plainly', () => {
    expect(percentText('5.0000')).toBe('5%')
    expect(percentText('2.5000')).toBe('2.5%')
  })
})

describe('money edges', () => {
  it('rounds a percent charge half up to the kobo', () => {
    const fee = (percent: string) => ({ basis: 'percent', amount: null, percent }) as const
    // 0.005 → 0.01 (half up), 0.0049 → 0.00, and an uneven percent keeps its kobo.
    expect(chargeAmount(fee('0.0050'), '100.00')).toBe('0.01')
    expect(chargeAmount(fee('0.0049'), '100.00')).toBe('0.00')
    expect(chargeAmount(fee('2.5000'), '33333333.33')).toBe('833333.33')
    expect(chargeAmount(fee('0.0001'), '999999999999.99')).toBe('1000000.00')
  })

  it('reads a fixed charge to 2 decimals and a missing amount as zero', () => {
    expect(chargeAmount({ basis: 'fixed', amount: '150000.5', percent: null }, '1.00')).toBe(
      '150000.50',
    )
    expect(chargeAmount({ basis: 'fixed', amount: null, percent: null }, '1.00')).toBe('0.00')
  })

  it('rounds a raised price half up at every step, and keeps the kobo without a step', () => {
    expect(raiseBy('750000.00', '100', '1000000.00')).toBe('2000000.00')
    expect(raiseBy('1250000.00', '10', '100000.00')).toBe('1400000.00')
    expect(raiseBy('100.05', '3.3333', null)).toBe('103.38')
    expect(raiseBy('0.01', '50', null)).toBe('0.02')
  })

  it('lowers a price with a negative percent, rounding the same way', () => {
    expect(raiseBy('85000000.00', '-5', '1000000.00')).toBe('81000000.00')
    expect(raiseBy('85000000.00', '-5', null)).toBe('80750000.00')
  })

  it('refuses a raised price numeric(14,2) cannot hold', () => {
    expect(() => raiseBy('999999999999.99', '1', null)).toThrow(RangeError)
  })

  it('names a change that rounds to nothing as no change, never "-0.0%"', () => {
    expect(priceChangePercent('85000000.00', '84999999.00')).toBe('0.0%')
    expect(priceChangePercent('0.00', '5.00')).toBe('new')
  })
})
