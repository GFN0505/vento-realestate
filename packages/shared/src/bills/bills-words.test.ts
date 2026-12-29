import { describe, expect, it } from 'vitest'
import {
  approvalTaxIdText,
  billApprovedNotice,
  billBooksNotStartedMessage,
  billDateMovedText,
  billDueWords,
  billEntryDescription,
  invoiceExistsMessage,
  invoiceTotalDiffersMessage,
  overUnbilledMessage,
  quantityWords,
  rateDiffersText,
  residencyText,
  vatRuleMissingOnText,
  whtAboutText,
  whtHowText,
  whtMissingText,
  whtRuleMissingMessage,
} from './bills-words'

describe('bill words', () => {
  it('says when a bill is due, in Lagos days', () => {
    expect(billDueWords('2027-01-09', '2026-12-28')).toBe('Due 9 Jan 2027')
    expect(billDueWords('2026-12-28', '2026-12-28')).toBe('Due today')
    expect(billDueWords('2026-12-27', '2026-12-28')).toBe('1 day overdue')
    expect(billDueWords('2026-12-16', '2026-12-28')).toBe('12 days overdue')
  })

  it('refuses more than is received and not billed with the unit', () => {
    expect(overUnbilledMessage('800.000', 'bag', 'PO-0007')).toBe(
      'Only 800 bags are received and not billed on PO-0007.',
    )
    expect(overUnbilledMessage('1.000', 'bag', 'PO-0007')).toBe(
      'Only 1 bag is received and not billed on PO-0007.',
    )
  })

  it('names the earlier bill for the same invoice', () => {
    expect(invoiceExistsMessage('BUA-INV-55821', 'BUA Distributors Ltd', 'BILL-0012')).toBe(
      'BUA-INV-55821 from BUA Distributors Ltd is already recorded as BILL-0012.',
    )
  })

  it('says both totals when the invoice differs from the lines', () => {
    expect(invoiceTotalDiffersMessage('21070000.00', '21070500.00')).toBe(
      'The lines come to ₦21,070,000.00 and the invoice says ₦21,070,500.00. Check the lines or the invoice total.',
    )
  })

  it('explains a bill date moved past a locked month', () => {
    const books = { lockedThrough: '2026-10-31', ledgerStartOn: '2026-09-30' }
    expect(billDateMovedText(books, '2026-10-28', '2026-11-01')).toBe(
      'October is locked, so this bill is booked on 1 Nov 2026. The invoice date stays 28 Oct.',
    )
    expect(billDateMovedText(books, '2026-11-02', '2026-11-02')).toBeNull()
  })

  it('explains a bill date moved past the start', () => {
    const books = { lockedThrough: null, ledgerStartOn: '2026-11-30' }
    expect(billDateMovedText(books, '2026-11-28', '2026-12-01')).toBe(
      'The books start after 30 Nov 2026, so this bill is booked on 1 Dec 2026. The invoice date stays 28 Nov.',
    )
  })

  it('shows a rate that differs from the PO, the WHT gap and the books notice', () => {
    expect(rateDiffersText('9900.00', '9800.00', 'bag')).toBe('₦9,900.00 a bag · PO says ₦9,800.00')
    expect(whtRuleMissingMessage('building_construction', '5 Jan 2027')).toBe(
      'No WHT rate for building construction on 5 Jan 2027. Ask Vento Real Estate support.',
    )
    expect(billBooksNotStartedMessage('Victoria Gardens Dev. Ltd')).toBe(
      "Start Victoria Gardens Dev. Ltd's books first. Bills post to the ledger, so they wait for its opening balances.",
    )
  })

  it('writes quantities without trailing zeros, with thousands', () => {
    expect(quantityWords('2000.000')).toBe('2,000')
    expect(quantityWords('12.500')).toBe('12.5')
  })
})

describe('approval and posting words', () => {
  it('names the bill, the entry and the WHT at today’s rule', () => {
    expect(billApprovedNotice('BILL-0001', 'JE-0215')).toBe('BILL-0001 approved · JE-0215 posted')
    expect(billEntryDescription('BILL-0001', 'BUA Distributors Ltd', 'BUA-INV-55821')).toBe(
      'Bill BILL-0001 · BUA Distributors Ltd · BUA-INV-55821',
    )
    expect(whtAboutText('supply_goods', '2.0000', '392000.00', false)).toBe(
      "WHT about ₦392,000.00 · 2% supply of goods at today's rule",
    )
    expect(whtAboutText('supply_goods', '4.0000', '784000.00', true)).toBe(
      "WHT about ₦784,000.00 · 4%, doubled without a TIN at today's rule",
    )
    // Missing is said, never shown as 0%.
    expect(whtAboutText('rent', null, null, false)).toBe('No WHT rate for rent or hire today')
    // The parts the bill page shows on their own, without cutting the sentence up.
    expect(whtHowText('supply_goods', '2.0000', false)).toBe("2% supply of goods at today's rule")
    expect(whtMissingText('rent')).toBe('No WHT rate for rent or hire today')
  })

  it('says where a vendor is for tax, a person resident and a company based', () => {
    expect(residencyText('individual', true, 'Lagos')).toBe('Resident in Nigeria · Lagos')
    expect(residencyText('company', true, null)).toBe('Based in Nigeria')
    expect(residencyText('company', false, null)).toBe('Based outside Nigeria')
    expect(residencyText('individual', false, null)).toBe('Not resident in Nigeria')
  })

  it('says a bill with no VAT rate on its date cannot be saved', () => {
    expect(vatRuleMissingOnText('3 Dec 2026')).toBe(
      "Vento Real Estate has no VAT rate for 3 Dec 2026 yet, so this bill can't be saved. Contact Vento Real Estate support.",
    )
  })
})

describe('approvalTaxIdText', () => {
  it('shows a company TIN’s last 4, and a person’s tax ID only as on file', () => {
    expect(approvalTaxIdText('company', { form: 'company_tin', last4: '0001' })).toBe(
      'TIN ••••0001',
    )
    expect(approvalTaxIdText('company', null)).toBe('No TIN')
    expect(approvalTaxIdText('individual', { form: 'nin', last4: '4567' })).toBe('NIN on file')
    expect(approvalTaxIdText('individual', { form: 'tax_id', last4: '0417' })).toBe(
      'Tax ID on file',
    )
    expect(approvalTaxIdText('individual', null)).toBe('No tax ID')
  })
})
