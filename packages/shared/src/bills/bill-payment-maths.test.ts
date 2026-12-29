import { describe, expect, it } from 'vitest'
import {
  lineBases,
  outstanding,
  paymentTotals,
  smallPayerExempt,
  whtAuthorityOf,
  whtLine,
} from './bill-payment-maths'

// Finance slice 9 plan §9 "Shared": pro rata to the kobo, the last payment takes the rest, the
// small paying company's limit at its edges, and who receives the WHT. Rates and limits here are
// test inputs, as the API passes them in from statutory_rules.

const fresh = (amount: string) => ({ amount, basesBefore: '0.00' })

describe('lineBases', () => {
  it('BUA paid in full: the base is the line before VAT', () => {
    expect(lineBases([fresh('19600000.00')], '21070000.00', '21070000.00', true)).toEqual([
      '19600000.00',
    ])
  })

  it('Lagos Roofing paid half: WHT on half the work', () => {
    expect(lineBases([fresh('25000000.00')], '26875000.00', '13437500.00', false)).toEqual([
      '12500000.00',
    ])
  })

  it('two lines over two payments: pro rata half up, then the exact remainders', () => {
    const lines = [fresh('1000000.00'), fresh('333333.33')]
    const first = lineBases(lines, '1433333.33', '500000.00', false)
    expect(first).toEqual(['348837.21', '116279.07'])
    expect(whtLine({ base: '348837.21', rate: '2.0000', multiplier: '1' })).toBe('6976.74')
    expect(whtLine({ base: '116279.07', rate: '5.0000', multiplier: '1' })).toBe('5813.95')
    expect(paymentTotals(['6976.74', '5813.95'], '500000.00')).toEqual({
      wht: '12790.69',
      bank: '487209.31',
      positive: true,
    })
    const after = lines.map((l, i) => ({ ...l, basesBefore: first[i] ?? '0' }))
    const rest = lineBases(after, '1433333.33', '933333.33', true)
    expect(rest).toEqual(['651162.79', '217054.26'])
    expect(whtLine({ base: '651162.79', rate: '2.0000', multiplier: '1' })).toBe('13023.26')
    expect(whtLine({ base: '217054.26', rate: '5.0000', multiplier: '1' })).toBe('10852.71')
    expect(paymentTotals(['13023.26', '10852.71'], '933333.33').bank).toBe('909457.36')
  })

  it('never takes more than is left of a line, even when rounding up', () => {
    // 1.00 of a 1.00 line already based at 0.99: a pro rata of 0.50 is cut to what's left.
    expect(lineBases([{ amount: '1.00', basesBefore: '0.99' }], '1.08', '0.54', false)).toEqual([
      '0.01',
    ])
  })
})

describe('whtLine', () => {
  it('rounds half a kobo up, doubles with a multiplier of 2 and is nil at 0', () => {
    expect(whtLine({ base: '10.25', rate: '2.0000', multiplier: '1' })).toBe('0.21')
    expect(whtLine({ base: '25000000.00', rate: '2.0000', multiplier: '2.0000' })).toBe(
      '1000000.00',
    )
    expect(whtLine({ base: '25000000.00', rate: '2.0000', multiplier: '0' })).toBe('0.00')
  })
})

describe('smallPayerExempt', () => {
  const limit = '2000000.00'
  it('exactly the limit is within it; a kobo more crosses', () => {
    expect(smallPayerExempt({ monthBefore: '1999999.99', bases: ['0.01'], limit })).toEqual({
      exempt: true,
      monthTotal: '2000000.00',
      crosses: false,
    })
    expect(smallPayerExempt({ monthBefore: '1999999.99', bases: ['0.02'], limit })).toMatchObject({
      exempt: false,
      crosses: true,
    })
  })

  it('a single payment above the limit is not exempt; a month already over never crosses again', () => {
    expect(smallPayerExempt({ monthBefore: '0', bases: ['2000000.01'], limit })).toMatchObject({
      exempt: false,
      crosses: true,
    })
    expect(smallPayerExempt({ monthBefore: '2100000.00', bases: ['1.00'], limit })).toMatchObject({
      exempt: false,
      crosses: false,
    })
  })
})

describe('whtAuthorityOf', () => {
  it('a company and a non-resident go to the NRS; a resident person to their state', () => {
    expect(whtAuthorityOf({ kind: 'company', resident: true, state: 'Lagos' })).toEqual({
      authority: 'nrs',
      state: null,
    })
    expect(whtAuthorityOf({ kind: 'individual', resident: true, state: 'Ogun' })).toEqual({
      authority: 'state',
      state: 'Ogun',
    })
    expect(whtAuthorityOf({ kind: 'individual', resident: false, state: null })).toEqual({
      authority: 'nrs',
      state: null,
    })
    expect(whtAuthorityOf({ kind: 'individual', resident: true, state: null })).toEqual({
      missing: 'state',
    })
  })
})

describe('paymentTotals and outstanding', () => {
  it('the bank pays settle less WHT, and a nil bank figure is refused', () => {
    expect(paymentTotals(['0.00'], '100.00')).toEqual({
      wht: '0.00',
      bank: '100.00',
      positive: true,
    })
    expect(paymentTotals(['100.00'], '100.00').positive).toBe(false)
  })

  it('what is left never goes below zero', () => {
    expect(outstanding('26875000.00', ['13437500.00'])).toBe('13437500.00')
    expect(outstanding('100.00', ['60.00', '40.00'])).toBe('0.00')
  })
})
