import { describe, expect, it } from 'vitest'
import { draft } from './journal.fixture'
import {
  balanceAnnouncement,
  cameBackText,
  removedText,
  sheetTitle,
  totalsText,
} from './journal-words'

describe('the journal sheet’s words', () => {
  it('names the sheet by where the journal stands', () => {
    expect(sheetTitle(undefined)).toBe('New journal')
    expect(sheetTitle(draft())).toBe('Journal draft · drafted by Aisha Bello')
    expect(sheetTitle(draft({ status: 'sent' }))).toBe('Waiting for approval')
  })

  it('says the totals, and what a screen reader hears', () => {
    expect(totalsText('1250000.00', '1250000.00')).toBe(
      'Debits ₦1,250,000.00 · Credits ₦1,250,000.00',
    )
    expect(balanceAnnouncement('1300000.00', '1250000.00', '50000.00')).toBe(
      'Debits ₦1,300,000.00 · Credits ₦1,250,000.00. Debits and credits differ by ₦50,000.00.',
    )
    expect(balanceAnnouncement('5.00', '5.00', '0.00')).toMatch(/Balanced$/)
  })

  it('says why a journal came back, with the approver’s own words', () => {
    expect(
      cameBackText({ kind: 'rejected', by: 'Aisha Bello', note: 'Use 1250 Advances instead.' }),
    ).toEqual({
      title: 'Aisha Bello sent this back: “Use 1250 Advances instead.”',
      detail: 'Change it and send again.',
      badge: 'Sent back',
      line: 'Sent back by Aisha Bello: Use 1250 Advances instead.',
    })
    expect(cameBackText({ kind: 'expired', by: null, note: null }).title).toBe(
      'This request expired. Send it again.',
    )
    expect(cameBackText({ kind: 'stale', by: null, note: 'December 2026 is locked.' }).title).toBe(
      'December 2026 is locked.',
    )
  })

  it('names a removed line by its account, or its place', () => {
    expect(removedText('1240 Prepayments', 2)).toBe('1240 Prepayments removed.')
    expect(removedText(null, 3)).toBe('Line 3 removed.')
  })
})
