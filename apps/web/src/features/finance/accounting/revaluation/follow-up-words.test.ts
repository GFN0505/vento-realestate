import { ORPCError } from '@orpc/client'
import { describe, expect, it } from 'vitest'
import { deadPick, refusalText } from './preview-refusal'
import { accountParts, balanceText, lockedDoneText, noRateViewOnlyText } from './revaluation-words'

const refusal = (reason: string | null, message: string, code = 'BAD_REQUEST') =>
  new ORPCError(code, { message, data: reason ? { reason } : undefined })

describe('revaluation refusals', () => {
  it('names the currency whose picked rate is gone, or drops every pick when it can’t', () => {
    const gone = refusal('rate_not_offered', "That GBP rate can't revalue 31 Oct 2026. Pick …")
    expect(deadPick(gone)).toBe('GBP')
    expect(deadPick(refusal(null, 'Input validation failed'))).toBeNull()
    expect(deadPick(refusal('too_many_rows', 'This company has 5,001 …'))).toBeUndefined()
    expect(deadPick(new Error('Failed to fetch'))).toBeUndefined()
  })

  it('says a refusal in the server’s words, a lost company plainly, else the connection', () => {
    expect(refusalText(refusal('too_many_rows', 'Up to 5,000.'), 'Offline')).toBe('Up to 5,000.')
    expect(refusalText(refusal(null, 'Not found', 'NOT_FOUND'), 'Offline')).toBe(
      "This company isn't one you can see. Pick another company at the top.",
    )
    expect(refusalText(new Error('Failed to fetch'), 'Offline')).toBe('Offline')
  })
})

describe('revaluation words for the edges', () => {
  it('says an overdrawn bank account, and a refund turned debit with its sign', () => {
    expect(balanceText({ balance: '-1200.00', currency: 'GBP', sale: null })).toBe(
      '£1,200.00 overdrawn',
    )
    expect(balanceText({ balance: '1200.00', currency: 'GBP', sale: null })).toBe('£1,200.00')
    expect(balanceText({ balance: '-9000.00', currency: 'GBP', sale: 'SUB-0007' })).toBe(
      '£9,000.00',
    )
    expect(balanceText({ balance: '50.00', currency: 'GBP', sale: 'SUB-0007' })).toBe('−£50.00')
  })

  it('keeps "Bank ··7890" and "· Refunds payable" whole when a name wraps', () => {
    expect(accountParts('1150-01 Access Bank ··7890')).toEqual(['1150-01 Access', 'Bank ··7890'])
    expect(accountParts('SUB-0005 · Refunds payable')).toEqual(['SUB-0005', '· Refunds payable'])
    expect(accountParts('Cash')).toEqual(['Cash'])
  })

  it('says a locked month with nothing to move, and a missing rate to a reader', () => {
    expect(lockedDoneText('2026-10-31')).toBe(
      'October 2026 is locked. Its balances are already revalued.',
    )
    expect(noRateViewOnlyText('GBP')).toBe('No GBP closing rate yet. Someone in Finance adds it.')
  })
})
