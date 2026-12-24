import { todayInLagos } from '@vento/ui/lib/format'
import { describe, expect, it } from 'vitest'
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

describe('Add quote with a vendor (procurement)', () => {
  it("sends the vendor's id, with its name as the supplier", () => {
    const today = todayInLagos()
    const bua = { id: '0193a000-0000-7000-8000-000000000700', name: 'BUA Distributors Ltd' }
    const result = quoteInput({ ...blankQuote(today, cement), rate: '9800', vendor: bua })
    expect(result).toEqual({
      ok: true,
      input: expect.objectContaining({ vendorId: bua.id, supplierName: 'BUA Distributors Ltd' }),
    })
  })

  it('keeps a typed supplier when no vendor is picked', () => {
    const today = todayInLagos()
    const result = quoteInput({
      ...blankQuote(today, cement),
      rate: '9800',
      supplierName: 'Dangote',
    })
    expect(result.ok && result.input).toMatchObject({ supplierName: 'Dangote' })
    expect(result.ok && 'vendorId' in result.input).toBe(false)
  })
})
