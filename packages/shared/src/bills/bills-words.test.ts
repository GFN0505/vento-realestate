import { describe, expect, it } from 'vitest'
import {
  billBooksNotStartedMessage,
  billDateMovedText,
  billDueWords,
  invoiceExistsMessage,
  invoiceTotalDiffersMessage,
  overUnbilledMessage,
  quantityWords,
  rateDiffersText,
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
