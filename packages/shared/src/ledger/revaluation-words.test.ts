import { describe, expect, it } from 'vitest'
import {
  foreignNairaWords,
  REVALUATION_ACCOUNT_OFF_FALLBACK,
  REVALUATION_TOO_LARGE_FALLBACK,
  ratesMissingMessage,
  revaluationCheckText,
  revaluationTooLargeMessage,
  revalueAtText,
  saleUnitLabel,
} from '../index'

// Slice 7 PR 2's words (Finance slice 7 plan §5, §9): the run's refusals, the checklist item and
// the bank balances once revalued.

describe('revaluation words', () => {
  it('asks for the missing closing rates by day', () => {
    expect(ratesMissingMessage(['GBP'], '2026-12-31')).toBe(
      'Add the GBP closing rate for 31 Dec 2026 first.',
    )
    expect(ratesMissingMessage(['EUR', 'GBP', 'USD'], '2026-12-31')).toBe(
      'Add the EUR, GBP and USD closing rates for 31 Dec 2026 first.',
    )
  })

  it('says the checklist item four ways, a missing rate first', () => {
    const at = { through: '2026-12-31', units: 2, changed: 1, net: '189000.00' }
    expect(revaluationCheckText({ ...at, missing: ['GBP'] })).toBe(
      'Add the GBP closing rate for 31 Dec 2026 first.',
    )
    expect(revaluationCheckText({ ...at, units: 0, changed: 0, missing: [] })).toBe(
      'No foreign balances at 31 Dec 2026.',
    )
    expect(revaluationCheckText({ ...at, changed: 0, missing: [] })).toBe(
      'Foreign balances are at the 31 Dec 2026 rate.',
    )
    expect(revaluationCheckText({ ...at, missing: [] })).toBe(
      "1 foreign balance isn't at the 31 Dec 2026 rate · net gain ₦189,000.00",
    )
    expect(revaluationCheckText({ ...at, changed: 2, net: '-54000.5', missing: [] })).toBe(
      "2 foreign balances aren't at the 31 Dec 2026 rate · net loss ₦54,000.50",
    )
    expect(revaluationCheckText({ ...at, changed: 2, net: '0.00', missing: [] })).toBe(
      "2 foreign balances aren't at the 31 Dec 2026 rate · net ₦0.00",
    )
  })

  it('labels a sale unit, the link and a figure too large', () => {
    expect(saleUnitLabel('SUB-0098', 'Refunds payable')).toBe('SUB-0098 · Refunds payable')
    expect(revalueAtText('2026-12-31')).toBe('Revalue at 31 Dec 2026')
    expect(revaluationTooLargeMessage('Wema Bank GBP ··6819', 'GBP')).toBe(
      'Wema Bank GBP ··6819 at that GBP rate is more than Vento Real Estate can store. Check the rate.',
    )
  })

  it('stops saying "at booked rates" once an account is revalued', () => {
    expect(foreignNairaWords({ revaluedOn: null, laterBooked: false })).toBe('at booked rates')
    expect(foreignNairaWords({ revaluedOn: '2026-12-31', laterBooked: false })).toBe(
      'at the 31 Dec 2026 rate',
    )
    expect(foreignNairaWords({ revaluedOn: '2026-12-31', laterBooked: true })).toBe(
      'revalued 31 Dec 2026, later money at booked rates',
    )
  })

  it('says a figure too large before saying balances are at the rate', () => {
    const at = { through: '2026-12-31', units: 1, changed: 0, net: '0.00', missing: [] }
    expect(
      revaluationCheckText({
        ...at,
        tooLarge: { account: 'Wema Bank GBP ··6819', currency: 'GBP' },
      }),
    ).toBe(revaluationTooLargeMessage('Wema Bank GBP ··6819', 'GBP'))
  })

  it('keeps the fallbacks whole sentences', () => {
    expect(REVALUATION_TOO_LARGE_FALLBACK).toBe(
      'A foreign balance is too large to revalue at that rate. Check the rate.',
    )
    expect(REVALUATION_ACCOUNT_OFF_FALLBACK).toMatch(/^An account that holds foreign money .+\.$/)
  })
})
