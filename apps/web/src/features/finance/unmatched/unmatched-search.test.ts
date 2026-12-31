import { describe, expect, it } from 'vitest'
import { validateUnmatchedSearch } from './unmatched-search'

const ID = '0190a0c0-0000-7000-8000-000000000201'

describe("Unmatched money in's address", () => {
  it('keeps a known reason, a later page and a payment id', () => {
    expect(validateUnmatchedSearch({ reason: 'sale_closed', page: '3', item: ID })).toEqual({
      reason: 'sale_closed',
      page: 3,
      item: ID,
    })
  })

  it('ignores a hand-edited reason, page 1 and an id that is not one', () => {
    expect(validateUnmatchedSearch({ reason: 'guess', page: '1', item: 'abc' })).toEqual({
      reason: undefined,
      page: undefined,
      item: undefined,
    })
  })
})
