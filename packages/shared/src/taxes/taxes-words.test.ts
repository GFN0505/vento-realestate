import { describe, expect, it } from 'vitest'
import { billPaidNotice } from '../bills/bill-payment-words'
import {
  creditNoteRef,
  nothingToRemitMessage,
  remitBeforePeriodMessage,
  remitStaleMessage,
  remittedNotice,
  tinShown,
  whtAuthorityName,
  whtDueRuleMissingMessage,
  whtDueWords,
  whtRemittanceEntryDescription,
  whtRemittanceMemo,
  whtRemittedMessage,
} from './taxes-words'

// The Taxes words (Finance slice 10 plan §1, §2, §7), as the toast, the refusals and the entry
// show them.

describe('the authority', () => {
  it('is named in full on the credit note', () => {
    expect(whtAuthorityName('nrs', null)).toBe('Nigeria Revenue Service')
    expect(whtAuthorityName('state', 'Ogun')).toBe('Ogun State Internal Revenue Service')
    expect(whtAuthorityName('state', 'FCT')).toBe('FCT Internal Revenue Service')
  })
})

describe('recording a remittance', () => {
  it('toasts the month, authority, amount and credit notes', () => {
    expect(remittedNotice('2026-12-01', 'nrs', null, '892000.00', 2)).toBe(
      'December WHT to the NRS recorded · ₦892,000.00 · 2 credit notes ready',
    )
    expect(remittedNotice('2026-12-01', 'state', 'Ogun', '40000.00', 1)).toBe(
      'December WHT to the Ogun State IRS recorded · ₦40,000.00 · 1 credit note ready',
    )
  })

  it('says why it refuses', () => {
    expect(nothingToRemitMessage('NRS', '2026-12-01', '2027-01-15')).toBe(
      'Nothing is left to remit to the NRS for December 2026 on or before 15 Jan 2027.',
    )
    expect(remitStaleMessage('2026-12-01', 'NRS', '932000.00', 3)).toBe(
      'December’s WHT to the NRS changed since you opened it: ₦932,000.00 from 3 payments now. Check and record again.',
    )
    expect(remitBeforePeriodMessage('2026-12-01')).toBe(
      'Date it on or after 1 Dec 2026: December’s WHT can’t be remitted before December.',
    )
    expect(whtDueRuleMissingMessage('state', '2027-01-01')).toBe(
      'No due-date rule for state WHT in January 2027. Ask Vento Real Estate support.',
    )
  })

  it('describes the entry and its memos', () => {
    expect(whtRemittanceEntryDescription('2026-12-01', 'NRS', 'NRS-WHT-2027-01-0048817')).toBe(
      'WHT remittance · December 2026 · NRS · ref NRS-WHT-2027-01-0048817',
    )
    expect(whtRemittanceMemo('2026-12-01', null)).toBe('WHT December 2026')
    expect(whtRemittanceMemo('2026-12-01', 'Ogun')).toBe('WHT December 2026 · Ogun')
    expect(creditNoteRef(1)).toBe('WHT-CN-0001')
    expect(creditNoteRef(12345)).toBe('WHT-CN-12345')
  })
})

describe('a vendor’s TIN', () => {
  it('is a company’s in full, a person’s last 4, or No TIN', () => {
    const company = { kind: 'company' as const, hasTaxId: true, last4: '0001' }
    expect(tinShown({ ...company, companyTin: '20417765-0001' })).toBe('20417765-0001')
    expect(tinShown({ ...company, hasTaxId: false, companyTin: null })).toBe('No TIN')
    // Removed or changed since the payment: what the payment froze, never "No TIN".
    expect(tinShown({ ...company, companyTin: null })).toBe('••••0001')
    expect(tinShown({ ...company, companyTin: ' ' })).toBe('••••0001')
    expect(tinShown({ ...company, companyTin: '31298845-0099' })).toBe('••••0001')
    const person = { kind: 'individual' as const, hasTaxId: true, companyTin: '1234' }
    expect(tinShown({ ...person, last4: '4821' })).toBe('••••4821')
    expect(tinShown({ ...person, hasTaxId: false, last4: null })).toBe('No TIN')
  })
})

describe('the due words', () => {
  it('reads each state', () => {
    const due = '2027-01-21'
    expect(whtDueWords({ state: 'due', days: 30 }, due, null)).toBe('Due 21 Jan 2027')
    expect(whtDueWords({ state: 'due_soon', days: 5 }, due, null)).toBe('Due in 5 days')
    expect(whtDueWords({ state: 'due_soon', days: 1 }, due, null)).toBe('Due in 1 day')
    expect(whtDueWords({ state: 'due_soon', days: 0 }, due, null)).toBe('Due today')
    expect(whtDueWords({ state: 'overdue', days: 3 }, due, null)).toBe('3 days overdue')
    expect(whtDueWords({ state: 'remitted', days: null }, due, '2027-01-15')).toBe(
      'Remitted 15 Jan 2027',
    )
    expect(whtDueWords({ state: 'remitted_late', days: 4 }, due, '2027-01-25')).toBe(
      'Remitted 4 days late',
    )
    expect(whtDueWords({ state: 'due', days: null }, null, null)).toBe('No due date')
  })
})

describe('a remitted payment', () => {
  it('can’t be reversed, and says what to do instead', () => {
    expect(
      whtRemittedMessage({
        wht: '392000.00',
        authorityLabel: 'NRS',
        remittedOn: '2027-01-15',
        reference: 'NRS-WHT-2027-01-0048817',
        creditNote: 'WHT-CN-0001',
      }),
    ).toBe(
      'Its ₦392,000.00 WHT was remitted to the NRS on 15 Jan 2027 (ref NRS-WHT-2027-01-0048817) and WHT-CN-0001 was issued, so this payment can’t be reversed. If the remittance is wrong, reverse the remittance first.',
    )
  })

  it('the pay toast names the due date once Taxes reads it', () => {
    expect(billPaidNotice('BILL-0001', '392000.00', ['NRS'], '2027-01-21')).toBe(
      'BILL-0001 paid · ₦392,000.00 WHT kept back for the NRS, due 21 Jan 2027',
    )
    expect(billPaidNotice('BILL-0001', '392000.00', ['NRS'])).toBe(
      'BILL-0001 paid · ₦392,000.00 WHT kept back for the NRS',
    )
  })
})

describe('credit note words (PR 2)', () => {
  it('prints rates from decimal text, with the category and doubling', async () => {
    const w = await import('./taxes-words')
    expect(w.whtRatePercent('2.0000')).toBe('2%')
    expect(w.whtRatePercent('7.5000')).toBe('7.5%')
    expect(w.whtRatePercent('10.0000')).toBe('10%')
    expect(
      w.creditNoteRateText({ rate: '4.0000', category: 'building_construction', doubled: true }),
    ).toBe('4% · building construction · no TIN, doubled')
    expect(w.creditNoteRateText({ rate: '2.0000', category: 'supply_goods', doubled: false })).toBe(
      '2% · supply of goods',
    )
  })

  it('names the subject by count and the queue’s toast', async () => {
    const w = await import('./taxes-words')
    expect(w.creditNoteEmailSubject('Victoria Gardens Dev. Ltd', '2026-12', 2)).toBe(
      'Withholding tax credit notes from Victoria Gardens Dev. Ltd · December 2026',
    )
    expect(w.creditNoteEmailSubject('Victoria Gardens Dev. Ltd', '2026-12', 1)).toBe(
      'Withholding tax credit note from Victoria Gardens Dev. Ltd · December 2026',
    )
    expect(w.emailCreditNotesNotice({ queued: 2, noEmail: 0, alreadySent: 0 })).toBe(
      'Emailing 2 credit notes',
    )
    expect(w.emailCreditNotesNotice({ queued: 1, noEmail: 2, alreadySent: 1 })).toBe(
      'Emailing 1 credit note · 2 credit notes’ vendors have no email address · 1 credit note already sent',
    )
    expect(w.emailCreditNotesNotice({ queued: 0, noEmail: 0, alreadySent: 0 })).toBe(
      'No credit notes to email.',
    )
    expect(w.tooManyEmailsMessage('WHT-CN-0001')).toBe(
      'WHT-CN-0001 was emailed 3 times today. Try again tomorrow.',
    )
  })
})
