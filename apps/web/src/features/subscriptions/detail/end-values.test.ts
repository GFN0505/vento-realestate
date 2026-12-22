import { describe, expect, it } from 'vitest'
import { draftProblems, endInput, quoteNow, startDraft } from './end-values'

const quote = {
  received: '42600000.00',
  currency: 'NGN' as const,
  receivedNgn: '42600000.00',
  termsPercent: '15.00',
  clause: '9.2',
  kept: '6390000.00',
  due: '36210000.00',
  termsKept: '6390000.00',
  changeReason: null,
}
const today = '2026-12-20'
const ok = { kind: 'defaulted' as const, today, subscribedOn: '2026-01-10', quote }

describe('the end sheet’s draft', () => {
  it('starts filled: the kind’s first reason and today', () => {
    expect(startDraft('defaulted', today)).toMatchObject({
      reason: 'missed_payments',
      effectiveOn: today,
    })
    expect(startDraft('cancelled', today).reason).toBe('buyer_asked')
  })

  it('asks why, and refuses a date before the sale or after today', () => {
    const d = { ...startDraft('defaulted', today), effectiveOn: '2026-12-21' }
    expect(draftProblems(d, ok)).toEqual({
      effectiveOn: 'Pick a date from 10 Jan 2026 to today.',
      note: 'Say why, in a few words',
    })
  })

  it('refuses a reason the kind doesn’t offer', () => {
    const d = { ...startDraft('defaulted', today), reason: 'buyer_asked' as const, note: 'Asked' }
    expect(draftProblems(d, ok).reason).toBe('Choose a reason')
  })

  it('refuses keeping more than was received, and a change without why', () => {
    const d = {
      ...startDraft('defaulted', today),
      note: 'Unreachable',
      changing: true,
      keptAmount: '42600000.01',
    }
    expect(draftProblems(d, ok)).toEqual({
      keptAmount: 'Enter an amount from ₦0.00 to ₦42,600,000.00',
      keptReason: 'Say why, in a few words',
    })
  })

  it('works out the refund with a changed deduction as it’s typed', () => {
    const d = { ...startDraft('defaulted', today), changing: true, keptAmount: '5000000' }
    expect(quoteNow(quote, d)).toMatchObject({
      kept: '5000000.00',
      due: '37600000.00',
      changed: true,
    })
    expect(quoteNow(quote, { ...d, keptAmount: '' })).toMatchObject({
      due: '36210000.00',
      changed: false,
    })
  })

  it('sends the version and money the sheet showed', () => {
    const d = {
      ...startDraft('defaulted', today),
      note: ' Unreachable since October ',
      changing: true,
      keptAmount: '5000000',
      keptReason: 'Signed before clause 9.2',
    }
    const data = {
      kind: 'defaulted' as const,
      version: 7,
      received: '42600000.00',
      currency: 'NGN' as const,
      receivedNgn: '42600000.00',
      receiptCount: 8,
      quote,
      can: { atOnce: false, needsApproval: true },
      blockers: [],
      unit: { number: 'C-09', listPriceNow: null },
      effects: [],
    }
    expect(endInput('sub-1', data, d)).toEqual({
      subscriptionId: 'sub-1',
      expectedVersion: 7,
      kind: 'defaulted',
      reason: 'missed_payments',
      note: 'Unreachable since October',
      effectiveOn: today,
      expectedReceived: '42600000.00',
      keptOverride: { amount: '5000000.00', reason: 'Signed before clause 9.2' },
    })
  })
})
