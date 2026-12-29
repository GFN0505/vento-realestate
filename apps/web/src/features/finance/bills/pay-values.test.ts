import { describe, expect, it } from 'vitest'
import { payStartFixture, WEMA } from './pay.fixture'
import {
  type PayValues,
  paidOnProblem,
  parsePay,
  payStartValues,
  payTouched,
  previewInputOf,
  settleProblem,
} from './pay-values'

const start = payStartFixture()
const KEY = '0193a000-0000-7000-8000-000000000f01'
const values = (patch: Partial<PayValues> = {}): PayValues => ({
  ...payStartValues(start, WEMA),
  ...patch,
})

describe('Record payment values', () => {
  it('starts at all that is left, paid today, from the remembered account', () => {
    expect(payStartValues(start, WEMA)).toEqual({
      settle: '21070000.00',
      paidOn: '2026-12-29',
      collectionAccountId: WEMA,
      bankReference: '',
      note: '',
    })
  })

  it('counts a changed amount, day or anything typed as a change worth asking about', () => {
    const at = values()
    expect(payTouched(at, at)).toBe(false)
    expect(payTouched(values({ settle: '1000.00' }), at)).toBe(true)
    expect(payTouched(values({ bankReference: '  ' }), at)).toBe(false)
    expect(payTouched(values({ note: 'Paid by transfer' }), at)).toBe(true)
  })

  it('refuses nothing, zero and more than is left, in the server’s words', () => {
    expect(settleProblem(start, '')).toBe('Enter an amount above 0.')
    expect(settleProblem(start, '0')).toBe('Enter an amount above 0.')
    expect(settleProblem(start, '21070000.01')).toBe(
      'Only ₦21,070,000.00 is left to pay on BILL-0001.',
    )
    expect(settleProblem(start, '13437500')).toBeNull()
  })

  it('keeps the day between the bill date and today', () => {
    expect(paidOnProblem(start, '2026-12-30')).toBe('Enter a date on or before today.')
    expect(paidOnProblem(start, '2026-12-02')).toBe(
      'Date it on or after 3 Dec 2026, when BILL-0001 was booked.',
    )
    expect(paidOnProblem(start, '')).toBe('Pick the day the bank paid it.')
    expect(paidOnProblem(start, '2026-12-03')).toBeNull()
  })

  it('asks the preview only for a readable amount and day, with the bill’s version', () => {
    expect(previewInputOf(start, values({ settle: '13437500' }))).toEqual({
      billId: start.billId,
      version: 4,
      settle: '13437500.00',
      paidOn: '2026-12-29',
    })
    expect(previewInputOf(start, values({ settle: '' }))).toBeNull()
    expect(previewInputOf(start, values({ paidOn: '2027-01-02' }))).toBeNull()
  })

  it('sends the payment with its request key, trimmed, leaving empty extras out', () => {
    const parsed = parsePay(start, values({ bankReference: ' 0045219877 ' }), KEY)
    expect(parsed).toEqual({
      ok: true,
      input: {
        billId: start.billId,
        version: 4,
        requestKey: KEY,
        settle: '21070000.00',
        paidOn: '2026-12-29',
        collectionAccountId: WEMA,
        bankReference: '0045219877',
      },
    })
  })

  it('names each field’s problem, an account not on offer included', () => {
    const parsed = parsePay(start, values({ settle: '0', collectionAccountId: '' }), KEY)
    expect(parsed).toEqual({
      ok: false,
      problems: {
        settle: 'Enter an amount above 0.',
        collectionAccountId: 'Pick the account it was paid from.',
      },
    })
  })
})
