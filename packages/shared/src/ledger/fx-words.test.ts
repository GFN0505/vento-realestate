import { describe, expect, it } from 'vitest'
import {
  accountUnusableMessage,
  differsFromCbnText,
  fxAllCompaniesMessage,
  nothingToRevalueMessage,
  notReachedMessage,
  rateExistsMessage,
  rateJumpMessage,
  rateMissingMessage,
  rateTargetLabel,
  rateUsedMessage,
  rateWithdrawnMessage,
  revaluationDateLabel,
  revaluationLockedMessage,
  revaluationPostedNotice,
  startLockedMessage,
  usedByText,
  weekChangeText,
  weekdayDayText,
} from './fx-words'
import { revaluedWords } from './words'

// FX rates and revaluation in the spec's words (Finance slice 7 plan §4, §7).

describe('rate words', () => {
  it('names the rate, its day and its weekday', () => {
    expect(weekdayDayText('2026-12-31')).toBe('Thu 31 Dec 2026')
    expect(weekdayDayText('2027-01-02')).toBe('Sat 2 Jan 2027')
    expect(rateTargetLabel({ source: 'cbn_official', currency: 'GBP', date: '2026-12-31' })).toBe(
      'CBN GBP 31 Dec 2026',
    )
  })

  it('refuses in the spec words', () => {
    expect(
      rateExistsMessage({
        source: 'cbn_official',
        currency: 'GBP',
        date: '2026-12-31',
        rate: '1975.000000',
      }),
    ).toBe("There's already a CBN GBP rate for 31 Dec 2026: ₦1,975.00. Correct it instead.")
    expect(
      rateJumpMessage({
        rate: '19750.000000',
        currency: 'GBP',
        percent: '900',
        above: true,
        previous: { rate: '1975.000000', date: '2026-12-31' },
      }),
    ).toBe('₦19,750.00 is 900% above the last GBP rate, ₦1,975.00 on 31 Dec 2026. Add it anyway?')
    expect(
      rateJumpMessage({
        rate: '1000.000000',
        currency: 'GBP',
        percent: '50',
        above: false,
        previous: { rate: '2000.000000', date: '2026-12-31' },
        later: true,
      }),
    ).toBe('₦1,000.00 is 50% below the next GBP rate, ₦2,000.00 on 31 Dec 2026. Add it anyway?')
    expect(rateUsedMessage('RCT-0031')).toBe(
      "RCT-0031 used this rate, so it can't be changed. Withdraw it and add the right one.",
    )
    expect(rateWithdrawnMessage('2027-01-02')).toBe(
      'This rate was withdrawn on 2 Jan 2027. Add the right rate instead.',
    )
    expect(fxAllCompaniesMessage(null)).toBe(
      'Only people with Accounting for every company can change a rate. Ask your organization owner.',
    )
    expect(fxAllCompaniesMessage('Olumide Bankole')).toBe(
      'Only people with Accounting for every company can change a rate. Ask Olumide Bankole (owner).',
    )
  })

  it('counts the others that used a rate', () => {
    expect(usedByText('RCT-0031', 1)).toBe('RCT-0031')
    expect(usedByText('RCT-0031', 2)).toBe('RCT-0031 and 1 other')
    expect(usedByText('RCT-0031', 3)).toBe('RCT-0031 and 2 others')
  })

  it("says the week's change with a sign", () => {
    expect(weekChangeText('0.8')).toBe('+0.8% on a week ago')
    expect(weekChangeText('-1.2')).toBe('−1.2% on a week ago')
    expect(weekChangeText('0.0')).toBe('No change on a week ago')
  })
})

describe('revaluation words', () => {
  it('labels the date and refuses in the spec words', () => {
    expect(revaluationDateLabel('month_end', '2026-12-31')).toBe('31 Dec 2026')
    expect(revaluationDateLabel('start', '2026-11-30')).toBe('the start, 30 Nov 2026')
    expect(notReachedMessage('2027-01-31')).toBe(
      "31 Jan 2027 hasn't come yet. Revalue on or after that day.",
    )
    expect(revaluationLockedMessage('Victoria Gardens Dev. Ltd', '2026-12-31')).toBe(
      'December 2026 is locked for Victoria Gardens Dev. Ltd. Ask for December to be reopened to revalue it.',
    )
    expect(startLockedMessage('Victoria Gardens Dev. Ltd', '2026-12-31', '2026-12-01')).toBe(
      "Victoria Gardens Dev. Ltd's books are locked through 31 Dec 2026, so the start can't be revalued. Ask for December to be reopened.",
    )
    expect(rateMissingMessage('GBP', '2026-12-31')).toBe(
      'Add the GBP closing rate for 31 Dec 2026 first.',
    )
    expect(accountUnusableMessage('Bank: Access GBP ··4410', '120', 'GBP', 'archived')).toBe(
      'Bank: Access GBP ··4410 is archived but still holds £120.00. Restore it to revalue it.',
    )
    expect(nothingToRevalueMessage('2026-12-31')).toBe(
      'Nothing to revalue. Every foreign balance is already at the 31 Dec 2026 rate.',
    )
  })

  it('names the gain, the loss or the net in the notice', () => {
    expect(revaluationPostedNotice('month_end', '2026-12-31', 'JE-0231', '189000.00')).toBe(
      'Revaluation at 31 Dec 2026 posted · JE-0231 · ₦189,000.00 gain',
    )
    expect(revaluationPostedNotice('month_end', '2026-12-31', 'JE-0232', '-52400.00')).toBe(
      'Revaluation at 31 Dec 2026 posted · JE-0232 · ₦52,400.00 loss',
    )
    expect(revaluationPostedNotice('start', '2026-11-30', 'JE-0010', '0.00')).toBe(
      'Revaluation at the start, 30 Nov 2026 posted · JE-0010 · net ₦0.00',
    )
  })

  it('says how a revalued bank balance reads', () => {
    expect(revaluedWords('2026-12-31', false)).toBe('at the 31 Dec 2026 rate')
    expect(revaluedWords('2026-12-31', true)).toBe(
      'revalued 31 Dec 2026, later money at booked rates',
    )
  })
})

describe('how far a typed rate is from CBN', () => {
  it.each([
    ['2.1', 'differs from CBN by 2.1%'],
    ['0.0', 'differs from CBN by under 0.1%'],
  ])('%s reads “%s”', (percent, words) => {
    expect(differsFromCbnText(percent)).toBe(words)
  })
})
