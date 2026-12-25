import { Decimal } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { type DayTotals, locatePage, runningBalances, signedText, sumBefore } from './running'

// The account ledger's pure parts (Finance slice 4 plan §9 "Running balance"): placing a page on
// its days from each day's count, and the balances after each row from the one before the page.

const day = (d: string, n: number, net: string, currency = '0'): DayTotals => ({
  day: d,
  n,
  debits: new Decimal(net).gt(0) ? new Decimal(net) : new Decimal(0),
  credits: new Decimal(net).lt(0) ? new Decimal(net).negated() : new Decimal(0),
  net: new Decimal(net),
  currency: new Decimal(currency),
})

const DAYS = [
  day('2026-12-01', 3, '300.00'),
  day('2026-12-02', 1, '-50.00'),
  day('2026-12-05', 5, '125.50'),
]

describe('locatePage', () => {
  it('puts the first page on the first day', () => {
    expect(locatePage(DAYS, 0, 2)).toEqual({ first: 0, skip: 0, last: 0 })
  })

  it('starts a page inside a day and runs over the following days', () => {
    expect(locatePage(DAYS, 2, 3)).toEqual({ first: 0, skip: 2, last: 2 })
  })

  it('starts exactly on a day boundary', () => {
    expect(locatePage(DAYS, 4, 2)).toEqual({ first: 2, skip: 0, last: 2 })
  })

  it('stops at the last day on the last, short page', () => {
    expect(locatePage(DAYS, 8, 50)).toEqual({ first: 2, skip: 4, last: 2 })
  })

  it('finds nothing past the end or on an empty period', () => {
    expect(locatePage(DAYS, 9, 1)).toEqual({ first: -1, skip: 0, last: -1 })
    expect(locatePage([], 0, 50)).toEqual({ first: -1, skip: 0, last: -1 })
  })
})

describe('running balances', () => {
  it('sums the days before a page', () => {
    expect(sumBefore(DAYS, 2).net.toFixed(2)).toBe('250.00')
    expect(sumBefore(DAYS, 0).net.toFixed(2)).toBe('0.00')
  })

  it('adds each row to the balance before it, in naira and the account currency', () => {
    const balances = runningBalances(
      { net: new Decimal('1000.00'), currency: new Decimal('10.00') },
      [
        { debit: '19600.00', credit: '0.00', currencyAmount: '10.00' },
        { debit: '0.00', credit: '21000.10', currencyAmount: '-10.50' },
        { debit: '0.00', credit: '0.05', currencyAmount: '0.00' },
      ],
      'GBP',
    )
    expect(balances).toEqual([
      { ngn: '20600.00', currency: { code: 'GBP', amount: '20.00' } },
      { ngn: '-400.10', currency: { code: 'GBP', amount: '9.50' } },
      { ngn: '-400.15', currency: { code: 'GBP', amount: '9.50' } },
    ])
  })

  it('shows naira only for an account without its own currency', () => {
    const [b] = runningBalances(
      { net: new Decimal(0), currency: new Decimal(0) },
      [{ debit: '5.00', credit: '0.00', currencyAmount: '5.00' }],
      null,
    )
    expect(b).toEqual({ ngn: '5.00', currency: null })
  })

  it('never writes a negative zero', () => {
    expect(signedText(new Decimal('-0'))).toBe('0.00')
    expect(signedText(new Decimal('5.00').minus('5.00'))).toBe('0.00')
  })
})
