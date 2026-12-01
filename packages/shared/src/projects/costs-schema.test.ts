import { describe, expect, it } from 'vitest'
import {
  addBoqItemInput,
  addRateInput,
  createMaterialInput,
  updateBoqItemInput,
  withdrawRateInput,
} from './costs-schema'
import { addDays, lagosTodayIso } from './progress'

const ID = '0192f6a0-0000-7000-8000-000000000001'

const messageOf = (r: { success: boolean; error?: { issues: { message: string }[] } }) =>
  r.error?.issues.map((i) => i.message)

const item = {
  projectId: ID,
  phaseId: ID,
  description: 'Cement 42.5R for blockwork',
  unit: 'bag',
  quantity: '18400',
  rate: '8600',
}

describe('BoQ item input', () => {
  it('normalises quantity to 3 decimals and money to 2', () => {
    expect(addBoqItemInput.parse(item)).toMatchObject({ quantity: '18400.000', rate: '8600.00' })
    expect(addBoqItemInput.parse({ ...item, quantity: '007.5' }).quantity).toBe('7.500')
  })

  it('refuses a quantity of 0, too many decimals, and an amount too large to store', () => {
    expect(messageOf(addBoqItemInput.safeParse({ ...item, quantity: '0' }))).toEqual([
      'Enter a quantity above 0',
    ])
    expect(messageOf(addBoqItemInput.safeParse({ ...item, quantity: '1.2345' }))).toEqual([
      'Enter a quantity like 18400 or 12.5',
    ])
    expect(
      messageOf(
        addBoqItemInput.safeParse({ ...item, quantity: '99999999999', rate: '999999999999' }),
      ),
    ).toEqual(['Quantity × rate is too large. Check both.'])
  })

  it('allows a rate of ₦0 (a rate-only item) and blank optional text as null', () => {
    expect(
      addBoqItemInput.parse({ ...item, rate: '0', specification: '  ', itemRef: '' }),
    ).toMatchObject({ rate: '0.00', specification: null, itemRef: null })
  })

  it('refuses unknown fields, so `amount` can never be sent', () => {
    expect(addBoqItemInput.safeParse({ ...item, amount: '1.00' }).success).toBe(false)
    expect(updateBoqItemInput.safeParse({ id: ID, expectedVersion: 1, amount: '1' }).success).toBe(
      false,
    )
  })
})

describe('material and rate inputs', () => {
  it('asks for a name and unit in plain words', () => {
    expect(
      messageOf(createMaterialInput.safeParse({ name: 'C', unit: '', group: 'steel' })),
    ).toEqual(['Enter a material name of at least 2 characters', 'Enter a unit, e.g. bag or tonne'])
  })

  it('refuses a rate of 0 and a date after today, and never takes a source', () => {
    const quote = { materialId: ID, rate: '9800', rateOn: lagosTodayIso() }
    expect(addRateInput.parse(quote)).toMatchObject({ rate: '9800.00' })
    expect(messageOf(addRateInput.safeParse({ ...quote, rate: '0' }))).toEqual([
      'Enter a rate above 0',
    ])
    expect(
      messageOf(addRateInput.safeParse({ ...quote, rateOn: addDays(lagosTodayIso(), 1) })),
    ).toEqual(['Enter a date on or before today.'])
    expect(addRateInput.safeParse({ ...quote, source: 'po' }).success).toBe(false)
    expect(addRateInput.parse({ ...quote, supplierName: '' }).supplierName).toBeNull()
  })

  it('asks why a rate is withdrawn', () => {
    expect(messageOf(withdrawRateInput.safeParse({ id: ID, reason: 'no' }))).toEqual([
      'Say why, e.g. typed 98,000 for 9,800',
    ])
  })
})
