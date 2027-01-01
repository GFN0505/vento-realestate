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

describe('Unmatched money in by source (slice 14)', () => {
  it('reads bank statement lines with their own line, sheet and journal', () => {
    expect(
      validateUnmatchedSearch({
        source: 'statement',
        line: ID,
        sheet: 'not-buyer-money',
        reason: 'unknown_account',
        item: ID,
      }),
    ).toMatchObject({
      source: 'statement',
      line: ID,
      sheet: 'not-buyer-money',
      item: undefined,
      reason: undefined,
    })
  })

  it('keeps Cleared on Paystack but only Open and Matched for bank lines', () => {
    expect(validateUnmatchedSearch({ status: 'cleared' }).status).toBe('cleared')
    expect(
      validateUnmatchedSearch({ source: 'statement', status: 'cleared' }).status,
    ).toBeUndefined()
    expect(validateUnmatchedSearch({ source: 'statement', status: 'resolved' }).status).toBe(
      'resolved',
    )
  })

  it('drops a journal without the payment it clears', () => {
    expect(validateUnmatchedSearch({ journal: 'new' }).journal).toBeUndefined()
    expect(validateUnmatchedSearch({ item: ID, journal: 'new' }).journal).toBe('new')
  })
})
