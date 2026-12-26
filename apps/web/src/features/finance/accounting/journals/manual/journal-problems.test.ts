import { ORPCError } from '@orpc/client'
import {
  bankParentMessage,
  COUNTERPARTY_NOT_TAKEN_MESSAGE,
  LINE_TOO_LARGE_MESSAGE,
  TOTALS_TOO_LARGE_MESSAGE,
} from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { draftProblems, firstProblemId, serverProblem } from './journal-problems'

const keys = ['l1', 'l2', 'l3']
const refusal = (code: string, message: string, data: Record<string, unknown>) =>
  new ORPCError(code, { message, data })

describe('the server’s refusals under their field', () => {
  it('puts a line refusal under that line’s field, counting the lines sent', () => {
    const error = refusal('CONFLICT', 'Trade payables is posted by Vento Real Estate.', {
      reason: 'control_account',
      position: 2,
      field: 'account',
    })
    expect(serverProblem(error, keys)).toEqual({
      form: {},
      lines: { l2: { accountId: 'Trade payables is posted by Vento Real Estate.' } },
    })
  })

  it('says a line too large for the ledger under its amount', () => {
    const error = refusal('BAD_REQUEST', LINE_TOO_LARGE_MESSAGE, {
      reason: 'amount_too_large',
      position: 3,
      field: 'amount',
    })
    expect(serverProblem(error, keys)?.lines.l3).toEqual({ amount: LINE_TOO_LARGE_MESSAGE })
  })

  it('puts a rate dated after the journal under the rate date, the rest under the rate', () => {
    const late = refusal('BAD_REQUEST', 'Use a rate dated on or before 12 Dec 2026.', {
      reason: 'fx_after_date',
      position: 1,
      field: 'rate',
    })
    expect(serverProblem(late, keys)?.lines.l1).toHaveProperty('fx.date')
    const missing = refusal('BAD_REQUEST', 'Enter the rate.', {
      reason: 'fx_needed',
      position: 1,
      field: 'rate',
    })
    expect(serverProblem(missing, keys)?.lines.l1).toHaveProperty('fx.rate')
  })

  it('puts a locked month under the date and a missing reason under the reason', () => {
    const locked = refusal('CONFLICT', 'December 2026 is locked.', {
      reason: 'books_locked',
      field: 'date',
    })
    expect(serverProblem(locked, keys)?.form).toEqual({ entryOn: 'December 2026 is locked.' })
    const why = refusal('BAD_REQUEST', 'Say why.', { reason: 'reason_required', field: 'reason' })
    expect(serverProblem(why, keys)?.form).toEqual({ reason: 'Say why.' })
  })

  it('leaves totals too large, an unknown line and a plain failure for above the buttons', () => {
    const totals = refusal('BAD_REQUEST', TOTALS_TOO_LARGE_MESSAGE, {
      reason: 'amount_too_large',
      field: 'amount',
    })
    expect(serverProblem(totals, keys)).toBeNull()
    expect(
      serverProblem(refusal('BAD_REQUEST', 'x', { position: 9, field: 'account' }), keys),
    ).toBeNull()
    expect(serverProblem(new TypeError('Failed to fetch'), keys)).toBeNull()
  })
})

describe('a saved draft’s problems', () => {
  it('sit under each line and the journal’s fields, unbalanced left to the foot', () => {
    const out = draftProblems(
      [
        { position: 1, field: 'account', message: '1240 Prepayments was archived.' },
        { position: null, field: 'amount', message: 'Debits and credits differ by ₦5.00.' },
        {
          position: null,
          field: 'reason',
          message: 'Say why this journal posts to Trade payables.',
        },
      ],
      keys,
    )
    expect(out).toEqual({
      form: { reason: 'Say why this journal posts to Trade payables.' },
      lines: { l1: { accountId: '1240 Prepayments was archived.' } },
    })
    expect(firstProblemId(out, keys)).toBe('journal-line-l1-accountId')
  })
})

describe('the line checks added with slice 5’s fix pass', () => {
  it('puts a company the account doesn’t take, and a bank parent, under the account', () => {
    const notTaken = refusal('BAD_REQUEST', COUNTERPARTY_NOT_TAKEN_MESSAGE, {
      reason: 'counterparty_not_taken',
      position: 1,
      field: 'counterparty',
    })
    expect(serverProblem(notTaken, keys)?.lines.l1).toEqual({
      accountId: COUNTERPARTY_NOT_TAKEN_MESSAGE,
    })
    const parent = refusal('CONFLICT', bankParentMessage('1100 Bank: NGN accounts'), {
      reason: 'bank_parent',
      position: 2,
      field: 'code',
    })
    expect(serverProblem(parent, keys)?.lines.l2).toEqual({
      accountId: bankParentMessage('1100 Bank: NGN accounts'),
    })
  })
})
