import { describe, expect, it } from 'vitest'
import {
  createPriceListInput,
  discountLimitPercent,
  priceChargeInput,
  sizeSqm,
  unitNumber,
  unitRunInput,
} from './schema'

const ID = '01936f1e-8b2a-7c3d-9e4f-5a6b7c8d9e0f'

const messages = (r: { success: boolean; error?: { issues: { message: string }[] } }) =>
  r.error?.issues.map((i) => i.message) ?? []

describe('sales schemas', () => {
  it('takes unit numbers of letters, digits, - and /', () => {
    expect(unitNumber.safeParse('A-14').success).toBe(true)
    expect(unitNumber.safeParse('12/3').success).toBe(true)
    expect(messages(unitNumber.safeParse('A 14'))).toEqual([
      'Use letters, digits, - or /, like A-14',
    ])
    expect(messages(unitNumber.safeParse('-A14'))).toEqual([
      'Use letters, digits, - or /, like A-14',
    ])
    expect(unitNumber.safeParse('ABCDEFGHIJKLM').success).toBe(false)
  })

  it('stores sizes as 2-dp m² above 0', () => {
    expect(sizeSqm.parse('180')).toBe('180.00')
    expect(sizeSqm.parse('142.5')).toBe('142.50')
    expect(messages(sizeSqm.safeParse('0'))).toEqual(['Enter a size above 0'])
  })

  it('bounds a charge percent to above 0 and at most 100', () => {
    const charge = (percent: string) =>
      priceChargeInput.safeParse({
        name: 'Legal fee',
        basis: 'percent',
        percent,
        due: 'with_deposit',
      })
    expect(charge('5').data?.percent).toBe('5.0000')
    expect(charge('100').success).toBe(true)
    expect(messages(charge('100.5'))).toEqual(['Enter 100% or less'])
    expect(messages(charge('0'))).toEqual(['Enter a percentage above 0'])
  })

  it('asks a fixed charge for an amount and a percent charge for a percent, never both', () => {
    const fixed = priceChargeInput.safeParse({
      name: 'Survey plan',
      basis: 'fixed',
      percent: '5',
      due: 'with_last_instalment',
    })
    expect(messages(fixed)).toEqual(['Enter an amount'])
  })

  it('allows up to 10 charges on a list', () => {
    const charge = { name: 'Fee', basis: 'fixed', amount: '1000', due: 'with_deposit' } as const
    const input = (n: number) => ({
      projectId: ID,
      name: 'Phase 3 prices',
      effectiveFrom: '2027-02-01',
      charges: Array.from({ length: n }, () => charge),
    })
    expect(createPriceListInput.safeParse(input(10)).success).toBe(true)
    expect(messages(createPriceListInput.safeParse(input(11)))).toEqual(['Add up to 10 charges'])
  })

  it('refuses a price of zero and the same type twice', () => {
    const r = createPriceListInput.safeParse({
      projectId: ID,
      name: 'Phase 3 prices',
      effectiveFrom: '2027-02-01',
      prices: [
        { typeId: ID, price: '0' },
        { typeId: ID, price: '1000' },
      ],
    })
    expect(messages(r)).toEqual(['Enter a price above 0', 'Price each type once'])
  })

  it('asks each run row for exactly one type', () => {
    const r = unitRunInput.safeParse({ projectId: ID, rows: [{ from: 'A-01', to: 'A-20' }] })
    expect(messages(r)).toEqual(['Choose a type'])
    const inline = unitRunInput.safeParse({
      projectId: ID,
      rows: [{ from: 'A-01', to: 'A-20', newTypeKey: 't1' }],
      newTypes: [{ key: 't1', name: '3-bed terrace', kind: 'house', bedrooms: 3, sizeSqm: '180' }],
    })
    expect(inline.success).toBe(true)
  })

  it('keeps the discount limit between 0 and 100 with 2 decimals', () => {
    expect(discountLimitPercent.parse('5')).toBe('5.00')
    expect(discountLimitPercent.parse('0')).toBe('0.00')
    expect(discountLimitPercent.safeParse('100.01').success).toBe(false)
  })
})
