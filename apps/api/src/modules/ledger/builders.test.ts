import { describe, expect, it } from 'vitest'
import { type Books, booksClosedError, closedFor, firstOpenDay } from './books'
import {
  type DraftLine,
  imbalance,
  LedgerBuildError,
  mirror,
  signedAmount,
  withRounding,
} from './lines'
import {
  coveredReversalLines,
  lagosDayOf,
  type ReceiptFacts,
  recordedLines,
} from './sources/receipt'
import { type RefundFacts, refundDueLines } from './sources/refund-due'
import { type RefundPaymentFacts, refundPaymentLines } from './sources/refund-payment'
import { type ReceiptSplit, splitOf } from './split'

// The pure builders and rules (Finance slice 2 plan §2 and §5): golden figures, the split, kobo
// rounding, mirrors and Lagos dates, with no database.

const show = (lines: readonly DraftLine[]) =>
  lines.map((l) => {
    const t = l.target
    const to = 'role' in t ? t.role : 'bank' in t ? `bank:${t.bank}` : t.accountId
    const fx = l.fx ? ` ${l.currency} ${l.amount} @${l.fx.rate}` : ''
    return `${l.side === 'debit' ? 'Dr' : 'Cr'} ${to} ${l.ngn}${fx}`
  })

const receipt = (o: Partial<ReceiptFacts> = {}): ReceiptFacts => ({
  id: 'r1',
  kind: 'receipt',
  number: 31,
  subscriptionId: 'sub',
  subscriptionNo: 142,
  contactId: 'buyer',
  projectId: 'vg',
  receivedOn: '2026-12-14',
  currency: 'NGN',
  collectionAccountId: 'wema',
  paystackTransactionId: null,
  unmatchedMoneyId: null,
  ...o,
})

const split = (amount: string, charges: string, rate: string | null = null): ReceiptSplit =>
  splitOf({
    id: 'r1',
    amount,
    amount_ngn: amount,
    currency: rate ? 'GBP' : 'NGN',
    fx_rate: rate,
    fx_rate_source: rate ? 'cbn_official' : null,
    fx_rate_date: rate ? '2026-12-14' : null,
    charges,
  })

describe('receipt lines', () => {
  it('RCT-0031: Dr bank ₦29,750,000.00, Cr 2200 ₦25,500,000.00 and 2210 ₦4,250,000.00', () => {
    const lines = recordedLines(receipt(), split('29750000.00', '4250000.00'))
    expect(show(lines)).toEqual([
      'Dr bank:wema 29750000.00',
      'Cr contract_liability 25500000.00',
      'Cr buyer_charges_held 4250000.00',
    ])
    expect(lines[1]?.dims).toEqual({ projectId: 'vg', subscriptionId: 'sub', contactId: 'buyer' })
    expect(lines[0]?.dims).toEqual({ projectId: 'vg', collectionAccountId: 'wema' })
  })

  it('credit beyond the balance (nothing on charge rows) is all buyer money held', () => {
    expect(show(recordedLines(receipt(), split('90000000.00', '0')))).toEqual([
      'Dr bank:wema 90000000.00',
      'Cr contract_liability 90000000.00',
    ])
  })

  it('£12,600 at ₦1,960 is ₦24,696,000.00 both sides', () => {
    const lines = recordedLines(receipt({ currency: 'GBP' }), split('12600.00', '0', '1960.000000'))
    expect(show(lines)).toEqual([
      'Dr bank:wema 24696000.00 GBP 12600.00 @1960.000000',
      'Cr contract_liability 24696000.00 GBP 12600.00 @1960.000000',
    ])
  })

  it('a foreign split that rounds a kobo apart gets one rounding line on the short side', () => {
    // £1,000.02 at 1,960.5 = ₦1,960,539.21; each £500.01 half is 980,269.605 → ₦980,269.61.
    const lines = recordedLines(
      receipt({ currency: 'GBP' }),
      split('1000.02', '500.01', '1960.500000'),
    )
    expect(show(lines)).toEqual([
      'Dr bank:wema 1960539.21 GBP 1000.02 @1960.500000',
      'Cr contract_liability 980269.61 GBP 500.01 @1960.500000',
      'Cr buyer_charges_held 980269.61 GBP 500.01 @1960.500000',
      'Dr rounding 0.01',
    ])
    expect(imbalance(lines).toFixed(2)).toBe('0.00')
  })

  it('throws when lines are more than a kobo per foreign line apart, or apart with none', () => {
    const l = (side: 'debit' | 'credit', ngn: string, currency = 'NGN'): DraftLine => ({
      target: { role: 'suspense' },
      side,
      ngn,
      currency,
      amount: ngn,
      fx: currency === 'NGN' ? null : { rate: '1', source: 'manual', date: '2026-12-14' },
      dims: {},
    })
    expect(() => withRounding([l('debit', '10.00'), l('credit', '9.99')])).toThrow(LedgerBuildError)
    expect(() => withRounding([l('debit', '10.00', 'GBP'), l('credit', '9.97', 'GBP')])).toThrow(
      LedgerBuildError,
    )
    expect(
      show(withRounding([l('debit', '10.00', 'GBP'), l('credit', '9.99', 'GBP')])).at(-1),
    ).toBe('Cr rounding 0.01')
  })

  it('a covered reversal is the recorded entry the other way round', () => {
    const lines = coveredReversalLines(receipt(), split('29750000.00', '4250000.00'))
    expect(show(lines)).toEqual([
      'Cr bank:wema 29750000.00',
      'Dr contract_liability 25500000.00',
      'Dr buyer_charges_held 4250000.00',
    ])
  })

  it('refuses an opening position as a receipt', () => {
    expect(() =>
      recordedLines(receipt({ kind: 'opening', collectionAccountId: null }), split('1.00', '0')),
    ).toThrow(/opening/)
  })
})

describe('mirror', () => {
  it('swaps sides, keeps account, rate and dimensions, negates the currency amount', () => {
    const [m] = mirror([
      {
        accountId: 'a2200',
        debit: '0.00',
        credit: '24696000.00',
        currency: 'GBP',
        currencyAmount: '-12600.00',
        fxRate: '1960.000000',
        fxRateSource: 'cbn_official',
        fxRateDate: '2026-12-14',
        projectId: 'vg',
        phaseId: null,
        subscriptionId: 'sub',
        contactId: 'buyer',
        counterpartyEntityId: null,
        collectionAccountId: null,
        memo: null,
      },
    ])
    expect(m).toMatchObject({ target: { accountId: 'a2200' }, side: 'debit', ngn: '24696000.00' })
    expect(m && signedAmount(m)).toBe('12600.00')
    expect(m?.dims).toMatchObject({ subscriptionId: 'sub', contactId: 'buyer', projectId: 'vg' })
  })
})

const refund = (o: Partial<RefundFacts> = {}): RefundFacts => ({
  id: 'f1',
  subscriptionId: 'sub',
  subscriptionNo: 98,
  contactId: 'buyer',
  projectId: 'vg',
  endedOn: '2026-12-20',
  currency: 'NGN',
  kept: '4200000.00',
  due: '23800000.00',
  keptNgn: '4200000.00',
  dueNgn: '23800000.00',
  fx: null,
  ...o,
})

describe('refund due lines', () => {
  it('SUB-0098: Dr 2200/2210 ₦28,000,000.00, Cr 2220 ₦23,800,000.00 and 4100 ₦4,200,000.00', () => {
    const lines = refundDueLines(refund(), [
      split('25500000.00', '1000000.00'),
      split('2500000.00', '0'),
    ])
    expect(show(lines)).toEqual([
      'Dr contract_liability 27000000.00',
      'Dr buyer_charges_held 1000000.00',
      'Cr refunds_payable 23800000.00',
      'Cr deductions_kept 4200000.00',
    ])
  })

  it('foreign: one debit per receipt at its rate; a gain when the receipts were worth more', () => {
    const fx = { rate: '1960.000000', source: 'cbn_official' as const, date: '2026-12-01' }
    const f = refund({
      currency: 'GBP',
      kept: '0.00',
      due: '15000.00',
      keptNgn: '0.00',
      dueNgn: '29400000.00',
      fx,
    })
    const lines = refundDueLines(f, [
      { ...split('10000.00', '0', '1960.000000'), currency: 'GBP' },
      { ...split('5000.00', '0', '1970.000000'), currency: 'GBP' },
    ])
    expect(show(lines)).toEqual([
      'Dr contract_liability 19600000.00 GBP 10000.00 @1960.000000',
      'Dr contract_liability 9850000.00 GBP 5000.00 @1970.000000',
      'Cr refunds_payable 29400000.00 GBP 15000.00 @1960.000000',
      'Cr fx_realised 50000.00',
    ])
  })
})

describe('the foreign currency balances before 7100 takes the naira difference', () => {
  it('throws when a foreign refund’s currency lines don’t net to zero', () => {
    const fx = { rate: '1960.000000', source: 'cbn_official' as const, date: '2026-12-01' }
    const f = refund({
      currency: 'GBP',
      kept: '0.00',
      due: '14999.99',
      keptNgn: '0.00',
      dueNgn: '29399980.40',
      fx,
    })
    const receipts = [{ ...split('15000.00', '0', '1960.000000'), currency: 'GBP' }]
    expect(() => refundDueLines(f, receipts)).toThrow(LedgerBuildError)
  })
})

describe('refund payment lines', () => {
  const pay = (o: Partial<RefundPaymentFacts> = {}): RefundPaymentFacts => ({
    id: 'p1',
    subscriptionId: 'sub',
    subscriptionNo: 98,
    contactId: 'buyer',
    projectId: 'vg',
    paidOn: '2026-12-22',
    currency: 'NGN',
    amount: '10000000.00',
    collectionAccountId: 'wema',
    fx: null,
    refundFx: null,
    ...o,
  })

  it('NGN: Dr 2220, Cr the bank', () => {
    expect(show(refundPaymentLines(pay()))).toEqual([
      'Dr refunds_payable 10000000.00',
      'Cr bank:wema 10000000.00',
    ])
  })

  it('foreign: a gain when the bank paid fewer naira than the refund carried', () => {
    const at = (rate: string) => ({ rate, source: 'bank' as const, date: '2026-12-22' })
    const lines = refundPaymentLines(
      pay({
        currency: 'GBP',
        amount: '5000.00',
        fx: at('1950.000000'),
        refundFx: at('1960.000000'),
      }),
    )
    expect(show(lines)).toEqual([
      'Dr refunds_payable 9800000.00 GBP 5000.00 @1960.000000',
      'Cr bank:wema 9750000.00 GBP 5000.00 @1950.000000',
      'Cr fx_realised 50000.00',
    ])
  })
})

describe('books and Lagos days', () => {
  const books = (o: Partial<Books> = {}): Books => ({
    companyName: 'Victoria Gardens Dev. Ltd',
    ledgerStartOn: '2026-11-30',
    openingSentAt: new Date(),
    startedAt: new Date(),
    lockedThrough: null,
    ...o,
  })

  it('dates a reversal by its Lagos day: 23:30 UTC on 31 Dec 2026 is 1 Jan 2027; 30 Nov is 1 Dec', () => {
    expect(lagosDayOf(new Date('2026-12-31T23:30:00Z'))).toBe('2027-01-01')
    expect(lagosDayOf(new Date('2026-11-30T23:00:00Z'))).toBe('2026-12-01')
    expect(lagosDayOf(new Date('2026-11-30T22:59:59Z'))).toBe('2026-11-30')
  })

  it('refuses on or before the lock and the start (inclusive); openings may sit on the start', () => {
    const b = books({ lockedThrough: '2026-12-31' })
    expect(closedFor(b, '2026-12-31')).toBe('books_locked')
    expect(closedFor(b, '2027-01-01')).toBeNull()
    expect(closedFor(books(), '2026-11-30')).toBe('books_before_start')
    expect(closedFor(books(), '2026-11-30', true)).toBeNull()
    expect(closedFor(books({ openingSentAt: null, startedAt: null }), '2026-11-01')).toBeNull()
    expect(closedFor(null, '2020-01-01')).toBeNull()
  })

  it('says a day before the start is before the start, even inside a lock', () => {
    const b = books({ lockedThrough: '2026-12-31' })
    expect(closedFor(b, '2026-10-15')).toBe('books_before_start')
    expect(closedFor(b, '2026-11-30')).toBe('books_before_start')
    // An opening source on the start inside a lock is still the lock's refusal.
    expect(closedFor(b, '2026-11-30', true)).toBe('books_locked')
    expect(closedFor(b, '2026-12-01')).toBe('books_locked')
  })

  it('names the company and its first day when a record is dated before the start', () => {
    const error = booksClosedError(books(), 'books_before_start', '2026-11-15')
    expect(error.message).toBe(
      'Books for Victoria Gardens Dev. Ltd in Vento Real Estate start on 1 Dec 2026. Date it later, or ask your accountant to adjust the opening balances.',
    )
    expect(error.data).toMatchObject({ reason: 'books_before_start' })
  })

  it('words a locked month as the spec does: the month typed, then the month after the lock', () => {
    const b = books({ lockedThrough: '2026-10-31' })
    expect(booksClosedError(b, 'books_locked', '2026-10-15').message).toBe(
      'October 2026 is locked for Victoria Gardens Dev. Ltd. Date it in November or ask for October to be reopened.',
    )
    expect(booksClosedError(b, 'books_locked', null).message).toBe(
      'That month is locked for Victoria Gardens Dev. Ltd. Date it in November or ask for it to be reopened.',
    )
    const yearEnd = books({ lockedThrough: '2026-12-31' })
    expect(booksClosedError(yearEnd, 'books_locked', '2026-12-05').message).toBe(
      'December 2026 is locked for Victoria Gardens Dev. Ltd. Date it in January 2027 or ask for December to be reopened.',
    )
    expect(booksClosedError(yearEnd, 'books_locked', '2026-12-05').data).toMatchObject({
      reason: 'books_locked',
    })
  })

  it('finds the first open day for goods received', () => {
    expect(firstOpenDay(books({ lockedThrough: '2026-12-31' }), '2026-12-15')).toBe('2027-01-01')
    expect(firstOpenDay(books(), '2026-11-28')).toBe('2026-12-01')
    expect(firstOpenDay(books(), '2026-12-15')).toBe('2026-12-15')
  })
})
