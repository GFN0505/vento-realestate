import { describe, expect, it } from 'vitest'
import { IDS, overviewFixture } from '../sales.fixture'
import {
  blankCharge,
  blankList,
  changeFor,
  checkList,
  listBody,
  nextName,
  nextPhase,
} from './price-list-values'

describe('Schedule next phase', () => {
  it('raises the current list by 8% and rounds to ₦1,000,000 (spec)', () => {
    const next = nextPhase(overviewFixture(), '8', '1000000.00')
    expect(next.prices[IDS.terrace]).toBe('92000000')
    expect(next.prices[IDS.fourBed]).toBe('106000000')
    // The A-01 corner premium: 90,000,000 → 97,000,000.
    expect(next.unitPrices.map((u) => u.price)).toEqual(['97000000'])
    expect(next.charges.map((c) => [c.name, c.percent])).toEqual([['Legal fee', '5']])
    expect(next.name).toBe('Phase 3 prices')
    expect(next.effectiveFrom).toBe('')
  })

  it('starts from the base prices while Raise by is empty', () => {
    expect(nextPhase(overviewFixture(), '', null).prices[IDS.terrace]).toBe('85000000')
  })

  it('names the next phase from the last one', () => {
    expect(nextName('Phase 2 prices')).toBe('Phase 3 prices')
    expect(nextName('Launch prices')).toBe('')
  })
})

describe('a draft’s fields', () => {
  it('sends only priced types and complete unit prices, and each charge by its basis', () => {
    const fields = {
      ...blankList(),
      name: 'Phase 3 prices',
      effectiveFrom: '2027-02-01',
      prices: { [IDS.terrace]: '92000000', [IDS.fourBed]: '' },
      unitPrices: [{ key: 'u', unitId: '', price: '1' }],
      charges: [{ ...blankCharge(), name: 'Legal fee', percent: '5', amount: '9' }],
    }
    expect(listBody(fields)).toMatchObject({
      prices: [{ typeId: IDS.terrace, price: '92000000' }],
      unitPrices: [],
      charges: [{ name: 'Legal fee', basis: 'percent', percent: '5', due: 'with_deposit' }],
    })
  })

  it('puts a problem on the field it belongs to', () => {
    const charge = { ...blankCharge(), name: '' }
    const run = checkList(IDS.project, {
      ...blankList(),
      effectiveFrom: '2027-02-01',
      prices: { [IDS.terrace]: '0' },
      charges: [charge],
    })
    expect(run.ok).toBe(false)
    if (run.ok) return
    expect(run.problems.name).toBe('Name the list, like Phase 3 prices')
    expect(run.problems[`price-${IDS.terrace}`]).toBe('Enter a price above 0')
    expect(run.problems[`charge-${charge.key}-name`]).toBe('Name the charge, like Legal fee')
  })

  it('shows the change against the current price', () => {
    expect(changeFor('85000000.00', '92000000')).toBe('+8.2%')
    expect(changeFor(null, '92000000')).toBe('new')
    expect(changeFor('85000000.00', '')).toBeNull()
  })
})
