import { describe, expect, it } from 'vitest'
import { todayInLagos } from '@/lib/format'
import { blankQuote, quoteInput } from './quote-values'

const cement = { id: '0193a000-0000-7000-8000-000000000600', name: 'Cement 42.5R', unit: 'bag' }

describe('Add quote values', () => {
  it('sends a quote with a supplier, and a price checked by hand without one', () => {
    const today = todayInLagos()
    expect(
      quoteInput({
        ...blankQuote(today, cement),
        rate: '9800',
        supplierName: ' BUA Distributors ',
      }),
    ).toEqual({
      ok: true,
      input: expect.objectContaining({
        materialId: cement.id,
        rate: '9800.00',
        rateOn: today,
        supplierName: 'BUA Distributors',
        note: null,
      }),
    })
    const entered = quoteInput({ ...blankQuote(today, cement), rate: '9800' })
    expect(entered.ok && entered.input.supplierName).toBeNull()
  })

  it('says what is missing or wrong, field by field', () => {
    const result = quoteInput({ ...blankQuote('2999-01-01'), rate: '0' })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.problems).toMatchObject({
      material: 'Choose a material, or create one',
      rate: 'Enter a rate above 0',
      rateOn: 'Enter a date on or before today.',
    })
  })
})
