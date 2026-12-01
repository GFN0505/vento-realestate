import { describe, expect, it } from 'vitest'
import { boqItem, costId } from './boq.fixture'
import {
  addInput,
  amountLine,
  blankFields,
  itemFields,
  rebaseFields,
  updateInput,
} from './item-values'

const PROJECT = costId(1)

describe('BoQ item values', () => {
  it('works out the amount live, to the kobo, from the typed text', () => {
    expect(amountLine('18,400', '8600')).toBe('18,400 × ₦8,600 = ₦158,240,000')
    expect(amountLine('2.5', '1999.99')).toBe('2.5 × ₦1,999.99 = ₦4,999.98')
    expect(amountLine('0.333', '0.05')).toBe('0.333 × ₦0.05 = ₦0.02')
    expect(amountLine('', '8600')).toBeNull()
    expect(amountLine('99999999999', '999999999999')).toBe(
      'Quantity × rate is too large. Check both.',
    )
  })

  it('adds an item with the shared rules: commas out, blanks as null', () => {
    const parsed = addInput(PROJECT, {
      ...blankFields(costId(103), 'Bill No. 3: Frame'),
      description: 'Cement 42.5R',
      unit: 'bag',
      quantity: '18,400',
      rate: '8600',
    })
    expect(parsed).toEqual({
      ok: true,
      input: expect.objectContaining({
        projectId: PROJECT,
        quantity: '18400.000',
        rate: '8600.00',
        specification: null,
        section: 'Bill No. 3: Frame',
        materialId: null,
      }),
    })
  })

  it('says what each blank or wrong field needs', () => {
    const parsed = addInput(PROJECT, {
      ...blankFields(costId(103)),
      quantity: '0',
      description: 'x',
    })
    expect(parsed.ok).toBe(false)
    if (parsed.ok) return
    expect(parsed.problems).toMatchObject({
      description: 'Describe the item in at least 2 characters',
      unit: 'Enter a unit, e.g. bag or tonne',
      quantity: 'Enter a quantity above 0',
      rate: 'Enter the rate. Use 0 for a rate-only item',
    })
  })

  it('sends only what changed in an edit, with quantity and rate together', () => {
    const item = boqItem()
    const initial = itemFields(item)
    expect(initial).toMatchObject({ quantity: '18400', rate: '8600' })
    const parsed = updateInput(item, initial, { ...initial, rate: '9000' })
    expect(parsed).toEqual({
      ok: true,
      input: { id: item.id, expectedVersion: 2, quantity: '18400.000', rate: '9000.00' },
    })
    const unlinked = updateInput(item, initial, { ...initial, material: null })
    expect(unlinked).toEqual({
      ok: true,
      input: { id: item.id, expectedVersion: 2, materialId: null },
    })
  })

  it("keeps this person's changes over a teammate's newer save", () => {
    const initial = itemFields(boqItem())
    const mine = { ...initial, rate: '9000' }
    const theirs = itemFields(boqItem({ description: 'Cement for frame', version: 3 }))
    expect(rebaseFields(initial, mine, theirs)).toMatchObject({
      rate: '9000',
      description: 'Cement for frame',
    })
  })
})
