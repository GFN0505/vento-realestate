import { describe, expect, it } from 'vitest'
import { Decimal } from '../common/decimal'
import {
  atTodayRates,
  changePercent,
  completionFromSums,
  editMovesMoney,
  isAmountTooLarge,
  lineAmount,
  movedByEdit,
  overBy,
  phaseBudgets,
  projectCompletion,
  remaining,
  sumMoney,
  usedPercent,
} from './costs-catalog'

describe('line amount', () => {
  it('rounds quantity × rate half up to the kobo, as Postgres round(…, 2) does', () => {
    expect(lineAmount('18400.000', '8600.00')).toBe('158240000.00')
    // 0.005 exactly: half up.
    expect(lineAmount('0.001', '5.00')).toBe('0.01')
    expect(lineAmount('0.001', '4.99')).toBe('0.00')
    expect(lineAmount('1.333', '0.75')).toBe('1.00')
    expect(lineAmount('2.5', '0.01')).toBe('0.03')
  })

  it('allows a rate-only item at ₦0 and refuses an amount numeric(14,2) cannot hold', () => {
    expect(lineAmount('12.000', '0.00')).toBe('0.00')
    expect(isAmountTooLarge('99999999999.999', '999999999999.99')).toBe(true)
    expect(isAmountTooLarge('1', '999999999999.99')).toBe(false)
  })

  it('totals 600 generated lines to the kobo, phase by phase and for the project', () => {
    const phases = ['a', 'b', 'c', 'd']
    const items = Array.from({ length: 600 }, (_, i) => {
      const quantity = `${(i * 37) % 9000}.${String((i * 7) % 1000).padStart(3, '0')}`
      const rate = `${(i * 113) % 50000}.${String((i * 29) % 100).padStart(2, '0')}`
      const q = quantity === '0.000' ? '1.000' : quantity
      return { phaseId: phases[i % 4] ?? 'a', quantity: q, rate, amount: lineAmount(q, rate) }
    })
    const budgets = phaseBudgets(items)
    for (const p of phases) {
      // Each amount is exact cents, so the sum is exact: kobo for kobo.
      const kobo = items
        .filter((i) => i.phaseId === p)
        .reduce((a, i) => a + BigInt(i.amount.replace('.', '')), 0n)
      expect(budgets.get(p)?.replace('.', '')).toBe(kobo.toString())
    }
    const projectKobo = items.reduce((a, i) => a + BigInt(i.amount.replace('.', '')), 0n)
    expect(sumMoney([...budgets.values()]).replace('.', '')).toBe(projectKobo.toString())
  })
})

describe('at today’s rates', () => {
  it('sums (latest − BoQ rate) × quantity over linked items with a latest rate only', () => {
    expect(
      atTodayRates([
        { quantity: '18400.000', rate: '8600.00', latestRate: '9800.00' },
        { quantity: '12.000', rate: '650000.00', latestRate: '640000.00' },
        { quantity: '50.000', rate: '1000.00', latestRate: null },
      ]),
    ).toBe('21960000.00')
    expect(atTodayRates([])).toBe('0.00')
  })

  it('rounds once at the end, not per line', () => {
    const items = [1, 2, 3].map(() => ({ quantity: '0.333', rate: '0.00', latestRate: '0.01' }))
    // 3 × 0.00333 = 0.00999 → 0.01; per line each would round to 0.00.
    expect(atTodayRates(items)).toBe('0.01')
  })
})

describe('budget vs actual words', () => {
  it('gives the change since the BoQ to 1 decimal, and nothing without a base', () => {
    expect(changePercent('9800.00', '8600.00')).toBe('14.0')
    expect(changePercent('8600.00', '9800.00')).toBe('-12.2')
    expect(changePercent('9800.00', null)).toBeNull()
    expect(changePercent('9800.00', '0.00')).toBeNull()
  })

  it('works out used %, remaining and over-by only when spent passes the budget', () => {
    expect(usedPercent('0.00', '3100000000.00')).toBe('0.0')
    expect(usedPercent('10.00', '0.00')).toBeNull()
    expect(remaining('550000000.00', '578000000.00')).toBe('-28000000.00')
    expect(overBy('578000000.00', '550000000.00')).toEqual({
      amount: '28000000.00',
      percent: '5.1',
    })
    expect(overBy('550000000.00', '550000000.00')).toBeNull()
  })
})

describe('MD project completion', () => {
  it('weights each project by its budget', () => {
    expect(
      projectCompletion([
        { percent: '50.00', budget: '300.00' },
        { percent: '10.00', budget: '100.00' },
      ]),
    ).toEqual({ percent: '40.00', weightedBy: 'budget' })
  })

  it('weighs a project without a BoQ as the average budget of those with one', () => {
    // Average budget 1010; (46 + 12.5) × 1010 + 81 × 1600 + 0 × 420 over 4 × 1010.
    const r = projectCompletion([
      { percent: '46.00', budget: '0.00' },
      { percent: '81.00', budget: '1600000000.00' },
      { percent: '12.50', budget: '0.00' },
      { percent: '0.00', budget: '420000000.00' },
    ])
    const expected = new Decimal(46)
      .plus(12.5)
      .times(1010)
      .plus(new Decimal(81).times(1600))
      .div(4040)
    expect(r).toEqual({ percent: expected.toDecimalPlaces(2).toFixed(2), weightedBy: 'budget' })
    expect(r.percent).toBe('46.70')
  })

  it('is the plain mean with no BoQ anywhere, and null with no project', () => {
    expect(
      projectCompletion([
        { percent: '46.00', budget: '0.00' },
        { percent: '81.00', budget: '0.00' },
        { percent: '12.50', budget: '0.00' },
        { percent: '0.00', budget: '0.00' },
      ]),
    ).toEqual({ percent: '34.88', weightedBy: 'default' })
    expect(projectCompletion([])).toEqual({ percent: null, weightedBy: 'default' })
  })

  it('finishes the SQL sums to the same figure as the list', () => {
    expect(
      completionFromSums({
        n: 3,
        sumPercent: '150.00',
        nWithBudget: 2,
        sumBudget: '400.00',
        sumPercentWithBudget: '60.00',
        sumPercentBudget: '16000.0000',
      }),
    ).toEqual(
      projectCompletion([
        { percent: '50.00', budget: '300.00' },
        { percent: '10.00', budget: '100.00' },
        { percent: '90.00', budget: '0.00' },
      ]),
    )
  })
})

describe('budget changes after the baseline (decision 0038)', () => {
  const item = { quantity: '18400.000', rate: '8600.00', phaseId: 'superstructure', unit: 'bag' }

  it('moves money only on a new quantity, rate, unit or phase, however numbers are written', () => {
    expect(editMovesMoney(item, {})).toBe(false)
    expect(editMovesMoney(item, { quantity: '18400', rate: '8600.00' })).toBe(false)
    expect(editMovesMoney(item, { phaseId: 'superstructure' })).toBe(false)
    expect(editMovesMoney(item, { quantity: '18400.001' })).toBe(true)
    expect(editMovesMoney(item, { rate: '9800' })).toBe(true)
    expect(editMovesMoney(item, { phaseId: 'roofing' })).toBe(true)
    expect(editMovesMoney(item, { unit: 'bag' })).toBe(false)
    expect(editMovesMoney(item, { unit: 'tonne' })).toBe(true)
  })

  it('counts |new − old| within a phase and the larger amount across phases', () => {
    const before = { amount: '158240000.00', phaseId: 'a' }
    expect(movedByEdit(before, { amount: '180320000.00', phaseId: 'a' })).toBe('22080000.00')
    expect(movedByEdit(before, { amount: '150000000.00', phaseId: 'a' })).toBe('8240000.00')
    expect(movedByEdit(before, { amount: '150000000.00', phaseId: 'b' })).toBe('158240000.00')
    expect(movedByEdit(before, { amount: '158240000.00', phaseId: 'a' })).toBe('0.00')
  })
})
