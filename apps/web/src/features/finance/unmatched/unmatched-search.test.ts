import { describe, expect, it } from 'vitest'
import { validateUnmatchedSearch } from './unmatched-search'

const ID = '0190a0c0-0000-7000-8000-000000000201'
const SALE = '0190a0c0-0000-7000-8000-000000000301'

describe("Unmatched money in's address", () => {
  it('keeps a known reason, a view, a later page, a payment and its picked sale', () => {
    expect(
      validateUnmatchedSearch({
        reason: 'sale_closed',
        status: 'resolved',
        page: '3',
        item: ID,
        sale: SALE,
      }),
    ).toEqual({ reason: 'sale_closed', status: 'resolved', page: 3, item: ID, sale: SALE })
  })

  it('ignores a hand-edited reason or view, page 1 and an id that is not one', () => {
    expect(
      validateUnmatchedSearch({ reason: 'guess', status: 'open', page: '1', item: 'abc' }),
    ).toEqual({
      reason: undefined,
      status: undefined,
      page: undefined,
      item: undefined,
      sale: undefined,
    })
  })

  it('drops a picked sale with no payment open', () => {
    expect(validateUnmatchedSearch({ sale: SALE }).sale).toBeUndefined()
  })
})
