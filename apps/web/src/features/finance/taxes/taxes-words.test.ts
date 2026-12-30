import { describe, expect, it } from 'vitest'
import { notes, periodFixture, remittanceFixture, remittedPeriod } from './taxes.fixture'
import {
  cancelledNotesText,
  dueBadgeText,
  earlierChipText,
  missingRuleText,
  noteRange,
  notesState,
  partRemittedText,
  periodCounts,
  periodFigure,
  recordButtonText,
  remitFigureText,
  remittanceHead,
  remittanceLine,
  remittanceMeta,
  remitUpToText,
  reversalEndedText,
  reversedParts,
  reverseRemittanceConsequence,
} from './taxes-words'

describe('a period’s words', () => {
  it('leads with what is left, its payments and vendors, and by when once it’s near', () => {
    const p = periodFixture()
    expect(periodFigure(p)).toBe('₦892,000.00')
    expect(periodCounts(p)).toBe('2 payments · 2 vendors')
    const soon = periodFixture({ state: 'due_soon', dueWords: 'Due in 5 days' })
    expect(periodCounts(soon)).toBe('2 payments · 2 vendors · by 21 Jan 2027')
    expect(dueBadgeText(soon)).toBe('Due in 5 days')
  })

  it('shows what was remitted once nothing is left', () => {
    expect(periodFigure(remittedPeriod())).toBe('₦892,000.00')
    expect(partRemittedText(remittedPeriod())).toBeNull()
  })

  it('says what is left after a remittance, and why', () => {
    const p = remittedPeriod({ left: '40000.00', leftCount: 1, state: 'due' })
    expect(partRemittedText(p)).toEqual({
      lead: '1 of 2 payments left to remit',
      why: '1 payment recorded after the remittance of 15 Jan 2027',
    })
  })

  it('with no due-date rule, the badge says so and the rule’s words show on their own', () => {
    const missing = 'No due-date rule for state WHT in January 2027. Ask Vento Real Estate support.'
    const p = periodFixture({ dueOn: null, dueWords: missing })
    expect(dueBadgeText(p)).toBe('No due date')
    expect(missingRuleText(p)).toBe(missing)
    expect(missingRuleText(periodFixture())).toBeNull()
  })

  it('names an earlier month, overdue when it is', () => {
    expect(earlierChipText({ label: 'November 2026', leftNgn: '300000.00', overdue: true })).toBe(
      'November 2026 · ₦300,000.00 · overdue',
    )
  })
})

describe('a remittance’s words', () => {
  it('reads as a line with its day, account, reference and amount', () => {
    expect(remittanceHead(remittanceFixture())).toBe('₦892,000.00 · paid 15 Jan 2027')
    expect(remittanceMeta(remittanceFixture())).toBe('Wema ··6789 · ref NRS-WHT-2027-01-0048817')
    expect(remittanceLine(remittanceFixture())).toBe(
      '₦892,000.00 · paid 15 Jan 2027 · Wema ··6789 · ref NRS-WHT-2027-01-0048817',
    )
    expect(noteRange(remittanceFixture())).toBe('WHT-CN-0001 to WHT-CN-0002')
    expect(
      noteRange(remittanceFixture({ creditNotes: notes({ count: 1, last: 'WHT-CN-0001' }) })),
    ).toBe('WHT-CN-0001')
  })

  it('says where its credit notes stand, most pressing first', () => {
    const at = (patch: Parameters<typeof notes>[0]) =>
      notesState(remittanceFixture({ creditNotes: notes(patch) }))
    expect(at({})).toEqual({ kind: 'not_sent', text: 'Not emailed yet' })
    expect(at({ queued: 2 })).toEqual({ kind: 'sending', text: 'Sending 2…' })
    expect(at({ emailed: 1, failed: 1 })).toEqual({ kind: 'failed', text: '1 emailed · 1 failed' })
    // Vendors, not notes: 22 notes to one vendor with no address is one vendor.
    expect(at({ emailed: 1, noEmail: 22, noEmailVendors: 1 })).toEqual({
      kind: 'no_email',
      text: '1 emailed · 1 vendor has no email address',
    })
    expect(at({ noEmail: 3, noEmailVendors: 2 }).text).toBe('2 vendors have no email address')
    expect(at({ emailed: 2 })).toEqual({ kind: 'sent', text: 'All 2 emailed' })
  })

  it('reads cancelled once reversed, with how many vendors are told', () => {
    const r = remittanceFixture({
      creditNotes: notes({ emailed: 2 }),
      reversal: {
        state: 'reversed',
        reason: 'Wrong reference',
        by: 'Olumide Bankole',
        on: '2027-01-20',
        entry: { id: '0193a000-0000-7000-8000-00000000e002', number: 'JE-0251' },
        requestId: null,
      },
    })
    expect(notesState(r)).toEqual({
      kind: 'cancelled',
      text: 'WHT-CN-0001 to WHT-CN-0002 cancelled. 2 had been emailed, so their vendors are told.',
    })
    const one = remittanceFixture({ ...r, creditNotes: notes({ emailed: 1 }) })
    expect(cancelledNotesText(one)).toBe(
      'WHT-CN-0001 to WHT-CN-0002 cancelled. 1 had been emailed, so its vendor is told.',
    )
    expect(reversedParts(r.reversal ?? never())).toEqual([
      'Reversed 20 Jan 2027 by Olumide Bankole',
      '“Wrong reference”',
      'JE-0251',
    ])
  })

  it('says what reversing does before anyone approves', () => {
    expect(reverseRemittanceConsequence(remittanceFixture(), 'NRS')).toEqual([
      'Nothing changes until someone else approves.',
      'Then ₦892,000.00 goes back on WHT owed to the NRS and JE-0240 is reversed that day.',
      'WHT-CN-0001 to WHT-CN-0002 are cancelled. None had been emailed.',
    ])
  })

  it('says how a reversal ask ended unapproved', () => {
    expect(
      reversalEndedText({
        how: 'rejected',
        by: 'Olumide Bankole',
        comment: 'The receipt is right',
      }),
    ).toBe('Reversal rejected by Olumide Bankole · “The receipt is right”')
    expect(reversalEndedText({ how: 'expired', by: 'Someone', comment: null })).toBe(
      'Reversal request expired',
    )
    expect(reversalEndedText({ how: 'out_of_date', by: 'Someone', comment: null })).toMatch(
      /^Reversal request out of date/,
    )
  })
})

describe('Record remittance’s words', () => {
  it('names the figure, the day it’s for and the button’s amount', () => {
    expect(remitFigureText('892000.00', 2, 2)).toBe('₦892,000.00 from 2 payments to 2 vendors')
    expect(remitFigureText('40000.00', 1, 1)).toBe('₦40,000.00 from 1 payment to 1 vendor')
    expect(remitUpToText('2027-01-15', '2027-01-21')).toBe(
      'Payments up to 15 Jan 2027 · due 21 Jan 2027',
    )
    expect(recordButtonText('892000.00')).toBe('Record ₦892,000.00 remittance')
    expect(recordButtonText(null)).toBe('Record remittance')
  })
})

function never(): never {
  throw new Error('the fixture has a reversal')
}
