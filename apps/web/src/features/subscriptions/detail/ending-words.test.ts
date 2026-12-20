import { describe, expect, it } from 'vitest'
import {
  confirmWords,
  deductionBasis,
  endedByLine,
  endedChip,
  endedTitle,
  endSubtitle,
  noTerms,
  paymentsText,
} from './ending-words'
import { subscriptionFixture } from './subscription.fixture'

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

describe('ending a sale’s words', () => {
  it('names the buyer, unit, term and price under the title', () => {
    const s = subscriptionFixture({
      buyer: { id: 'b', name: 'Tunde Bakare', emailMasked: null },
      project: { id: 'p', name: 'Lekki Pearl' },
      unit: { id: 'u', number: 'C-09' },
      contractPrice: '72000000.00',
      plan: { depositAmount: '7200000.00', months: 12, firstInstalmentOn: null },
    })
    expect(endSubtitle(s)).toBe('Tunde Bakare · Lekki Pearl C-09 · 12 months · ₦72,000,000.00')
  })

  it('counts payments in words', () => {
    expect(paymentsText(1)).toBe('1 payment')
    expect(paymentsText(8)).toBe('8 payments')
  })

  it('reads the deduction from its clause, and says when it was changed', () => {
    expect(deductionBasis(quote, false)).toBe('Clause 9.2 · 15% kept')
    expect(deductionBasis({ ...quote, clause: null }, false)).toBe('15% kept')
    expect(deductionBasis(quote, true)).toBe('Changed · terms: clause 9.2 · 15%, ₦6,390,000.00')
  })

  it('knows a project without refund terms', () => {
    expect(noTerms({ ...quote, termsPercent: '0.00', clause: null })).toBe(true)
    expect(noTerms(quote)).toBe(false)
  })

  it('dates the ended chip and names who ended and approved it', () => {
    const ending = {
      kind: 'defaulted' as const,
      reason: 'missed_payments' as const,
      endedOn: '2026-12-15',
      byName: 'Grace Umeh',
      approvers: ['Aisha Bello', 'Olumide Bankole'],
    }
    expect(endedChip(ending)).toBe('Defaulted 15 Dec 2026')
    expect(endedTitle(ending)).toBe('Defaulted 15 Dec 2026 · Missed payments')
    expect(endedByLine(ending)).toBe(
      'Ended by Grace Umeh, approved by Aisha Bello, Olumide Bankole',
    )
    expect(endedByLine({ ...ending, approvers: [] })).toBe('Ended by Grace Umeh')
  })

  it('confirms a cancellation with nothing received, saying it can’t be undone', () => {
    const s = subscriptionFixture({ number: 'SUB-0044', unit: { id: 'u', number: 'B-07' } })
    expect(confirmWords(s, 'cancelled')).toEqual({
      title: 'Cancel SUB-0044?',
      body: "B-07 becomes available and the letter of offer is marked void. This can't be undone.",
      confirm: 'Cancel subscription',
    })
  })
})
