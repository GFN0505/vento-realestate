import { describe, expect, it } from 'vitest'
import {
  amlHoldsText,
  bankStatementsText,
  betweenText,
  controlText,
  lockManyNotice,
  openingEquityText,
  paystackClearingText,
  sinceThenText,
  suspenseText,
  waitingBillText,
  waitingJournalsText,
} from './close-words'

// The close checklist's words (Finance slice 6 plan §5 "Checklist"), as the page shows them.

const NOV = { from: '2026-11-01', through: '2026-11-30', label: 'November 2026' }

describe('close checklist words', () => {
  it('says what was found, or that nothing was', () => {
    expect(amlHoldsText(NOV, 2, '14000000.00')).toBe(
      '2 receipts held for AML review · ₦14,000,000.00',
    )
    expect(amlHoldsText(NOV, 0, '0.00')).toBe('Nothing received in November 2026 is held.')
    expect(suspenseText('2026-11-30', '250000.00')).toBe('₦250,000.00 on suspense at 30 Nov 2026')
    expect(suspenseText('2026-11-30', '0.00')).toBe('Nothing on suspense at 30 Nov 2026.')
    expect(openingEquityText('12000000.00')).toBe('₦12,000,000.00 still on opening balance equity')
  })

  it('words a control account against its records', () => {
    expect(controlText('buyer_money', '2026-11-30', 3, '250000.00')).toBe(
      "3 sales differ from payments' record · ₦250,000.00",
    )
    expect(controlText('construction_cost', '2026-11-30', 1, '60000.00')).toBe(
      "1 project differs from Projects' actual cost · ₦60,000.00",
    )
    expect(controlText('refunds_payable', '2026-11-30', 0, '0.00')).toBe(
      "The ledger agrees with what's still due for every refund at 30 Nov 2026.",
    )
  })

  it('words the pairs, the notes and lock many', () => {
    expect(
      betweenText('2026-11-30', {
        pairs: 2,
        differing: 1,
        total: '500000.00',
        untagged: 0,
        hidden: 1,
      }),
    ).toBe("1 pair differs · ₦500,000.00 · 1 pair includes a company you can't see")
    expect(
      betweenText('2026-11-30', {
        pairs: 1,
        differing: 0,
        total: '0.00',
        untagged: 0,
        hidden: 0,
        notStarted: ['Parkview Homes Ltd'],
      }),
    ).toBe("Parkview Homes Ltd hasn't started its books, so that pair can't be compared yet")
    expect(
      sinceThenText({ from: '2026-10-01', through: '2026-10-31' }, 2, ['2026-11-01', '2026-11-01']),
    ).toBe('2 deliveries received in October posted on 1 Nov 2026; they stay where they posted')
    expect(waitingJournalsText(NOV, 1)).toBe(
      "1 journal dated in November 2026 is waiting for approval. If it's approved after the lock, it expires.",
    )
    expect(waitingBillText('BILL-0004', '2026-11-28')).toBe(
      "BILL-0004 is waiting for approval and dated 28 Nov. If it's approved after the lock, its request expires and the bill goes back to draft.",
    )
    expect(lockManyNotice('November 2026', { count: 2, name: null }, 1)).toBe(
      'November 2026 locked for 2 companies. 1 company skipped',
    )
  })
})

describe('Paystack clearing on the month-end checklist', () => {
  it('says which way the books stand against what Paystack still owes', () => {
    expect(paystackClearingText('2027-01-31', '2000.00', 1, 0, 'less')).toBe(
      'Paystack clearing is ₦2,000.00 less than the payments Paystack still owes you at 31 Jan 2027',
    )
    expect(paystackClearingText('2027-01-31', '500.00', 2, 1, 'more')).toBe(
      'Paystack clearing is ₦500.00 more than the payments Paystack still owes you on 2 Paystack accounts at 31 Jan 2027 · 1 settlement flagged',
    )
    expect(paystackClearingText('2027-01-31', '0.00', 0, 0)).toBe(
      'Paystack clearing matches the payments Paystack still owes you at 31 Jan 2027.',
    )
  })

  it('says which bank accounts differ from their statements, one or many', () => {
    const none = { differs: 0, short: 0, toMatch: 0 }
    expect(bankStatementsText('2026-12-31', none)).toBe(
      'Every bank account agrees with its last statement at 31 Dec 2026.',
    )
    expect(bankStatementsText('2026-12-31', { ...none, differs: 1, toMatch: 6 })).toBe(
      '1 bank account differs from its statement · 6 lines to match',
    )
    expect(bankStatementsText('2026-12-31', { differs: 2, short: 1, toMatch: 1 })).toBe(
      "2 bank accounts differ from their statements · 1 bank account's last statement ends before 31 Dec 2026 · 1 line to match",
    )
  })
})
