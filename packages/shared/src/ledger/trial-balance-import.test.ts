import { describe, expect, it } from 'vitest'
import { firstBooksDay, isMonthEnd, monthEnd, monthEndBefore } from './books'
import { parseTrialBalanceRow, readAmount } from './trial-balance-import'

// The trial balance row reader (Finance slice 3 plan §4 `openings.importLines`) and the books'
// date helpers: what the browser shows as problems and the server reads again.

const row = (cells: Partial<Parameters<typeof parseTrialBalanceRow>[0]> = {}) => ({
  row: 14,
  code: '6150',
  ...cells,
})

describe('trial balance rows', () => {
  it('reads a naira debit or credit, with commas and ₦', () => {
    expect(parseTrialBalanceRow(row({ debit: '₦1,250,000.5', memo: '  Rent  ' }))).toEqual({
      ok: true,
      value: {
        row: 14,
        code: '6150',
        project: null,
        otherCompany: null,
        side: 'debit',
        ngn: '1250000.50',
        foreign: null,
        memo: 'Rent',
      },
    })
    const credit = parseTrialBalanceRow(row({ credit: '1 000', debit: '0' }))
    expect(credit.ok && credit.value).toMatchObject({ side: 'credit', ngn: '1000.00' })
  })

  it('reads the other company of an intercompany row, tidied, and leaves a blank one out', () => {
    const due = parseTrialBalanceRow(
      row({ code: '2510', credit: '570000000', otherCompany: '  Parkview Residences SPV Ltd ' }),
    )
    expect(due.ok && due.value).toMatchObject({
      code: '2510',
      side: 'credit',
      otherCompany: 'Parkview Residences SPV Ltd',
    })
    const blank = parseTrialBalanceRow(row({ debit: '1', otherCompany: '   ' }))
    expect(blank.ok && blank.value.otherCompany).toBeNull()
  })

  it('names the row and field for each problem', () => {
    expect(parseTrialBalanceRow(row({ code: 'x', debit: '10', credit: '5' }))).toEqual({
      ok: false,
      problems: [
        { row: 14, field: 'code', message: 'Enter an account code, like 6150' },
        { row: 14, field: 'credit', message: 'Enter a debit or a credit, not both' },
      ],
    })
    const neither = parseTrialBalanceRow(row())
    expect(neither.ok ? [] : neither.problems.map((p) => p.field)).toEqual(['debit'])
    const unreadable = parseTrialBalanceRow(row({ debit: '12.345' }))
    expect(unreadable.ok ? [] : unreadable.problems.map((p) => p.field)).toEqual(['debit'])
  })

  it('reads a foreign row whose naira is the amount at the rate, rounded half up', () => {
    // £0.05 at ₦1,960.10 = ₦98.005, half up to ₦98.01.
    const half = parseTrialBalanceRow(
      row({
        debit: '98.01',
        currencyAmount: '0.05',
        rate: '1960.1',
        rateDate: '30/11/2026',
        rateSource: 'CBN',
      }),
    )
    expect(half.ok && half.value.foreign).toEqual({
      amount: '0.05',
      rate: '1960.100000',
      source: 'cbn_official',
      date: '2026-11-30',
    })
    const off = parseTrialBalanceRow(
      row({
        debit: '98.00',
        currencyAmount: '0.05',
        rate: '1960.1',
        rateDate: '2026-11-30',
        rateSource: 'bank',
      }),
    )
    expect(off.ok ? [] : off.problems).toEqual([
      { row: 14, field: 'rate', message: '0.05 at 1960.100000 is ₦98.01, not ₦98.00' },
    ])
  })

  it('wants the four foreign cells together, each readable', () => {
    const partial = parseTrialBalanceRow(row({ debit: '10', rate: '1960' }))
    expect(partial.ok ? [] : partial.problems.map((p) => p.field)).toEqual(['rate'])
    const bad = parseTrialBalanceRow(
      row({
        debit: '10',
        currencyAmount: '0',
        rate: '-1',
        rateDate: '31/02/2026',
        rateSource: 'guess',
      }),
    )
    expect(bad.ok ? [] : bad.problems.map((p) => p.field)).toEqual([
      'currencyAmount',
      'rate',
      'rateDate',
      'rateSource',
    ])
  })

  it('reads amounts strictly', () => {
    expect(readAmount('1,000')).toBe('1000.00')
    expect(readAmount('-5')).toBeNull()
    expect(readAmount('1e5')).toBeNull()
  })
})

describe('books dates', () => {
  it('knows a month-end, the one before a day, and the first day of the books', () => {
    expect(['2026-11-30', '2028-02-29', '2026-12-31'].map(isMonthEnd)).toEqual([true, true, true])
    expect(['2026-11-29', '2027-02-28'].map(isMonthEnd)).toEqual([false, true])
    expect(monthEndBefore('2026-12-03')).toBe('2026-11-30')
    expect(monthEndBefore('2026-11-30')).toBe('2026-10-31')
    expect(monthEndBefore('2027-01-01')).toBe('2026-12-31')
    expect(firstBooksDay('2026-11-30')).toBe('2026-12-01')
    expect(monthEnd.safeParse('2026-11-29').success).toBe(false)
    expect(monthEnd.safeParse('2026-11-30').success).toBe(true)
  })
})
