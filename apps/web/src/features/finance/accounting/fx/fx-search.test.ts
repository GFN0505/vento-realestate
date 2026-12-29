import { describe, expect, it } from 'vitest'
import { RATE_ID } from './fx.fixture'
import { isFiltered, validateFxSearch } from './fx-search'

describe('FX rates address', () => {
  it('keeps the currency, period, withdrawn switch and page', () => {
    expect(
      validateFxSearch({
        currency: 'GBP',
        from: '2026-12-01',
        to: '2026-12-31',
        withdrawn: 'true',
        page: 2,
      }),
    ).toMatchObject({
      currency: 'GBP',
      from: '2026-12-01',
      to: '2026-12-31',
      withdrawn: true,
      page: 2,
    })
  })

  it('drops a currency it has no rates for, a period the wrong way round and a bad page', () => {
    const s = validateFxSearch({ currency: 'JPY', from: '2026-12-31', to: '2026-12-01', page: 'x' })
    expect([s.currency, s.from, s.to, s.page]).toEqual([undefined, undefined, undefined, undefined])
    expect(isFiltered(s)).toBe(false)
  })

  it('opens Correct and Withdraw only with a rate, and fills Add only on Add', () => {
    expect(validateFxSearch({ sheet: 'correct' }).sheet).toBeUndefined()
    expect(validateFxSearch({ sheet: 'withdraw', rate: RATE_ID })).toMatchObject({
      sheet: 'withdraw',
      rate: RATE_ID,
    })
    expect(validateFxSearch({ sheet: 'add', rate: RATE_ID }).rate).toBeUndefined()
    expect(
      validateFxSearch({
        sheet: 'add',
        newCurrency: 'USD',
        newDate: '2026-12-24',
        newSource: 'bank',
      }),
    ).toMatchObject({ newCurrency: 'USD', newDate: '2026-12-24', newSource: 'bank' })
    expect(validateFxSearch({ newCurrency: 'USD' }).newCurrency).toBeUndefined()
  })
})
