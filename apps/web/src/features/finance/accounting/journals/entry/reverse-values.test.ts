import { ORPCError } from '@orpc/client'
import { describe, expect, it } from 'vitest'
import { checkReverse, PICK_A_DAY, reversePlace } from './reverse-values'

const refused = (code: 'CONFLICT' | 'BAD_REQUEST', reason: string) =>
  new ORPCError(code, { message: 'No', data: { reason } })

describe('checkReverse', () => {
  const today = '2027-01-09'
  it('takes today and a reason', () => {
    expect(checkReverse({ on: today, reason: 'Duplicate bill' }, '2026-12-12', today)).toEqual({})
  })
  it('asks for a day, not a future one, not before the journal', () => {
    expect(checkReverse({ on: '', reason: 'Dup' }, '2026-12-12', today).on).toBe(PICK_A_DAY)
    expect(checkReverse({ on: '2027-01-10', reason: 'Dup' }, '2026-12-12', today).on).toBe(
      'Pick today or an earlier day.',
    )
    expect(checkReverse({ on: '2026-12-11', reason: 'Dup' }, '2026-12-12', today).on).toBe(
      "Date the reversal on or after 12 Dec 2026, the journal's date.",
    )
  })
  it('asks why, in the shared words', () => {
    expect(checkReverse({ on: today, reason: ' a ' }, '2026-12-12', today).reason).toBe(
      'Say why it is being reversed',
    )
  })
})

describe('reversePlace', () => {
  it.each([
    ['date_in_future', 'date'],
    ['before_original', 'date'],
    ['books_locked', 'date'],
    ['books_before_start', 'date'],
    ['is_reversal', 'settled'],
    ['already_reversed', 'settled'],
    ['reversal_waiting', 'settled'],
    ['account_off', 'entry'],
    ['account_dimension', 'entry'],
    ['control_account', 'entry'],
    ['no_rule', 'approval'],
  ])('%s shows on %s', (reason, place) => {
    expect(reversePlace(refused('CONFLICT', reason))).toBe(place)
  })
  it('keeps a dropped connection in the approval sheet', () => {
    expect(reversePlace(new Error('Failed to fetch'))).toBe('approval')
  })
})
