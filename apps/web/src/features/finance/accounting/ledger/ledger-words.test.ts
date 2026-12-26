import { describe, expect, it } from 'vitest'
import { ledger, line } from './ledger.fixture'
import { lastPage } from './ledger-queries'
import { ledgerRows } from './ledger-rows'
import { ledgerPageParam, ledgerPeriod, validateLedgerSearch } from './ledger-search'
import {
  accountLineDetails,
  balanceText,
  crossesYearText,
  linesText,
  periodWords,
  yearRollText,
} from './ledger-words'

describe('account ledger words', () => {
  it('says a balance with its side', () => {
    expect(balanceText('612480150.00')).toBe('₦612,480,150.00 Dr')
    expect(balanceText('-4000.00')).toBe('₦4,000.00 Cr')
    expect(balanceText('0.00')).toBe('₦0.00')
    expect(balanceText('-168450.00', 'GBP')).toBe('£168,450.00 Cr')
  })

  it('names the empty period as the plan does', () => {
    expect(periodWords('2026-12-01', '2026-12-25')).toBe('from 1 to 25 Dec 2026')
    expect(periodWords('2026-12-01', '2026-12-31')).toBe('in December 2026')
    expect(periodWords('2026-12-25', '2026-12-25')).toBe('on 25 Dec 2026')
    expect(periodWords('2026-12-01', '2027-01-05')).toBe('from 1 Dec 2026 to 5 Jan 2027')
  })

  it('puts the sale, project and memo under a line', () => {
    expect(accountLineDetails(line(1, { memo: 'Bank transfer' }))).toEqual([
      'SUB-0142 · Adaeze Okonkwo',
      'Lekki Pearl',
      'Bank transfer',
    ])
    expect(
      accountLineDetails(
        line(1, {
          sale: { id: line(1).lineId, ref: null, buyer: null, removed: true },
          project: null,
        }),
      ),
    ).toEqual(['Sale removed by import undo'])
  })

  it('explains a period that crosses the financial year start', () => {
    expect(crossesYearText('2026-12-01', '2027-01-31', 1)).toContain('1 Jan 2027')
    expect(crossesYearText('2026-12-01', '2026-12-31', 1)).toBeNull()
    // A year starting in April: December to January stays inside it.
    expect(crossesYearText('2026-12-01', '2027-01-31', 4)).toBeNull()
  })
})

describe('a page of the account ledger', () => {
  it('heads every page after the first with the balance brought forward', () => {
    expect(ledgerRows(ledger(), 1).map((r) => r.kind)).toEqual(['line', 'line'])
    const forward = { balance: { ngn: '200000.00', currency: null }, entryDate: '2026-12-20' }
    const second = ledgerRows(
      ledger([line(51), line(52)], { page: 2, total: 52, broughtForward: forward }),
      1,
    )
    expect(second[0]).toEqual({ kind: 'forward', amount: '200000.00' })
  })

  it('shows the server’s brought-forward exactly, not one worked out from the first line', () => {
    // The first line alone would give 200,999.99: the server's figure is what's shown.
    const forward = { balance: { ngn: '0.10', currency: null }, entryDate: '2026-12-20' }
    const first = line(51, { debit: '0.20', balance: { ngn: '0.30', currency: null } })
    const rows = ledgerRows(ledger([first], { page: 2, broughtForward: forward }), 1)
    expect(rows[0]).toEqual({ kind: 'forward', amount: '0.10' })
  })

  it('marks a year roll between the line before the page and its first line', () => {
    const forward = { balance: { ngn: '-1500.00', currency: null }, entryDate: '2026-12-31' }
    const first = line(51, {
      entryDate: '2027-01-02',
      debit: '0.00',
      credit: '200.00',
      balance: { ngn: '-200.00', currency: null },
    })
    const rows = ledgerRows(ledger([first], { page: 2, broughtForward: forward }), 1)
    expect(rows.map((r) => r.kind)).toEqual(['forward', 'roll', 'line'])
    expect(rows[1]).toMatchObject({ start: '2027-01-01' })
  })

  it('marks where the financial year rolled, with no line of its own', () => {
    const income = ledger(
      [
        line(1, {
          entryDate: '2026-12-30',
          debit: '0.00',
          credit: '500.00',
          balance: { ngn: '-1500.00', currency: null },
        }),
        // The new year's first line: the balance starts again from its own amount.
        line(2, {
          entryDate: '2027-01-02',
          debit: '0.00',
          credit: '200.00',
          balance: { ngn: '-200.00', currency: null },
        }),
      ],
      { opening: { ngn: '-1000.00', currency: null }, to: '2027-01-31' },
    )
    const rows = ledgerRows(income, 1)
    expect(rows.map((r) => r.kind)).toEqual(['line', 'roll', 'line'])
    expect(rows[1]).toMatchObject({ start: '2027-01-01' })
    expect(yearRollText('2027-01-01', false)).toBe(
      '1 Jan 2027 · A new financial year: the balance starts again at zero.',
    )
  })

  it('marks nothing when the balance carries on across the year', () => {
    const asset = ledger([
      line(1, { entryDate: '2026-12-30', balance: { ngn: '151000.00', currency: null } }),
      line(2, { entryDate: '2027-01-02', balance: { ngn: '152000.00', currency: null } }),
    ])
    expect(ledgerRows(asset, 1).map((r) => r.kind)).toEqual(['line', 'line'])
  })
})

describe('account ledger address and figures', () => {
  it('counts the lines on a page, with thousands grouped', () => {
    expect(linesText(1, 50, 61)).toBe('1–50 of 61')
    expect(linesText(201, 50, 10_214)).toBe('10,001–10,050 of 10,214')
    expect(lastPage(0)).toBe(1)
    expect(lastPage(50)).toBe(1)
    expect(lastPage(51)).toBe(2)
  })

  it('keeps Latest in the address past the lists’ 9,999 pages', () => {
    expect(ledgerPageParam('10000')).toBe(10_000)
    expect(ledgerPageParam(250_000)).toBe(250_000)
    expect(validateLedgerSearch({ page: '10001' }).page).toBe(10_001)
    expect(ledgerPageParam('1000001')).toBeUndefined()
    expect(ledgerPageParam('1')).toBeUndefined()
  })

  it('takes a custom period only when both days are real and in order', () => {
    expect(validateLedgerSearch({ from: '2028-02-29', to: '2028-03-31' })).toMatchObject({
      from: '2028-02-29',
      to: '2028-03-31',
    })
    for (const bad of [
      { from: '2027-02-29', to: '2027-03-31' },
      { from: '2026-12-25', to: '2026-12-01' },
      { from: '1899-12-31', to: '2026-12-01' },
      { from: '2026-12-01' },
    ]) {
      expect(validateLedgerSearch(bad).from).toBeUndefined()
    }
  })

  it('defaults to this month so far, on the 31st and on the 1st', () => {
    expect(ledgerPeriod({}, '2026-12-31')).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect(ledgerPeriod({}, '2027-01-01')).toEqual({ from: '2027-01-01', to: '2027-01-01' })
  })
})
