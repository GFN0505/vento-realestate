import { describe, expect, it } from 'vitest'
import {
  balanceBreaks,
  balancesOf,
  fieldOfHeading,
  lineKeyText,
  looksLikeCash,
  occurrences,
  readBalance,
  readStatementRow,
  statementMappingProblem,
} from './import'

const TODAY = '2026-12-31'
const two = (cells: Record<string, string>) => readStatementRow(cells, 'two_columns', TODAY)
const signed = (cells: Record<string, string>) => readStatementRow(cells, 'signed', TODAY)
const base = { date: '28/12/2026', narration: 'TRF ADAEZE OKONK SUB-0142' }

describe('readStatementRow', () => {
  it('reads a credit from two columns, day first, to the kobo', () => {
    expect(two({ ...base, credit: '2,479,167.00', debit: '', balance: '612,500,000.00' })).toEqual({
      kind: 'line',
      lineOn: '2026-12-28',
      narration: 'TRF ADAEZE OKONK SUB-0142',
      reference: null,
      direction: 'credit',
      amount: '2479167.00',
      balance: '612500000.00',
    })
  })

  it('treats blank, 0.00 and a dash as an unused column', () => {
    for (const empty of ['', '0.00', '-']) {
      const r = two({ ...base, credit: empty, debit: '2,350.00' })
      expect(r).toMatchObject({ kind: 'line', direction: 'debit', amount: '2350.00' })
    }
  })

  it('refuses a row with both Credit and Debit filled', () => {
    expect(two({ ...base, credit: '10.00', debit: '5.00' })).toMatchObject({
      kind: 'problem',
      code: 'both_filled',
    })
  })

  it('leaves out a row with no amount (opening balance, totals)', () => {
    expect(two({ date: '', narration: 'Opening Balance', credit: '', debit: '' })).toEqual({
      kind: 'no_amount',
    })
  })

  it('reads signed amounts with a minus, DR and CR', () => {
    expect(signed({ ...base, amount: '-2,350.00' })).toMatchObject({
      direction: 'debit',
      amount: '2350.00',
    })
    expect(signed({ ...base, amount: '2,350.00 DR' })).toMatchObject({ direction: 'debit' })
    expect(signed({ ...base, amount: '1,500,000.00 CR' })).toMatchObject({
      direction: 'credit',
      amount: '1500000.00',
    })
  })

  it('drops a time part and reads Excel serials and words', () => {
    expect(two({ ...base, date: '02/01/2026 10:15', credit: '1.00' })).toMatchObject({
      lineOn: '2026-01-02',
    })
    expect(two({ ...base, date: '02-Jan-2026 10:15:00 AM', credit: '1.00' })).toMatchObject({
      lineOn: '2026-01-02',
    })
    expect(two({ ...base, date: '46019', credit: '1.00' })).toMatchObject({ lineOn: '2025-12-28' })
  })

  it('refuses a future date, more than two decimals, and an empty narration', () => {
    expect(two({ ...base, date: '01/01/2027', credit: '1.00' })).toMatchObject({
      code: 'date_in_future',
    })
    expect(two({ ...base, credit: '1.005' })).toMatchObject({ code: 'amount_unreadable' })
    expect(two({ ...base, narration: '  ', credit: '1.00' })).toMatchObject({
      code: 'narration_missing',
    })
  })

  it('reads a negative (overdrawn) balance', () => {
    expect(readBalance('-1,234.50')).toBe('-1234.50')
    expect(readBalance('(1,234.50)')).toBe('-1234.50')
    expect(readBalance('1,234.50 DR')).toBe('-1234.50')
    expect(readBalance('1,234.50 CR')).toBe('1234.50')
    expect(readBalance('')).toBeNull()
    expect(readBalance('abc')).toBe('unreadable')
  })
})

describe('running balance', () => {
  const l = (
    direction: 'credit' | 'debit',
    amount: string,
    balance: string,
    lineOn = '2026-12-01',
  ) => ({
    direction,
    amount,
    balance,
    lineOn,
  })

  it('follows oldest first', () => {
    const lines = [l('credit', '100.00', '1100.00'), l('debit', '50.00', '1050.00')]
    expect(balanceBreaks(lines)).toEqual({ order: 'oldest_first', breaks: [] })
    expect(balancesOf(lines, 'oldest_first')).toEqual({ opening: '1000.00', closing: '1050.00' })
  })

  it('follows newest first', () => {
    const lines = [l('debit', '50.00', '1050.00'), l('credit', '100.00', '1100.00')]
    expect(balanceBreaks(lines)).toEqual({ order: 'newest_first', breaks: [] })
    expect(balancesOf(lines, 'newest_first')).toEqual({ opening: '1000.00', closing: '1050.00' })
  })

  it('catches Credit and Debit mapped the wrong way round', () => {
    // The bank's credit of 100 read as a debit: the balance rose, so it can't follow.
    const lines = [
      l('debit', '10.00', '1010.00'),
      l('debit', '100.00', '1110.00'),
      l('credit', '20.00', '1090.00'),
    ]
    expect(balanceBreaks(lines).breaks.length).toBeGreaterThan(0)
  })
})

describe('lineKeyText and occurrences', () => {
  const line = {
    lineOn: '2026-12-28',
    direction: 'debit' as const,
    amount: '50.00',
    narration: 'sms  alert charges',
    balance: null,
  }

  it('is the same whatever the case and spacing of the narration', () => {
    expect(lineKeyText('acc', line)).toBe(
      lineKeyText('acc', { ...line, narration: 'SMS ALERT CHARGES' }),
    )
  })

  it('counts identical lines 1, 2 in file order', () => {
    const k = lineKeyText('acc', line)
    expect(occurrences([k, 'other', k])).toEqual([1, 1, 2])
  })
})

describe('mapping', () => {
  it('needs Date, Narration and Credit and Debit, or Amount', () => {
    expect(statementMappingProblem({ date: 'A', narration: 'B', credit: 'C', debit: 'D' })).toBe(
      null,
    )
    expect(statementMappingProblem({ date: 'A', narration: 'B', amount: 'C' })).toBe(null)
    expect(statementMappingProblem({ date: 'A', narration: 'B', credit: 'C' })).toMatchObject({
      code: 'mapping_incomplete',
    })
    expect(
      statementMappingProblem({ date: 'A', narration: 'B', amount: 'C', credit: 'D' }),
    ).not.toBeNull()
  })

  it("knows the six banks' headings (unverified against real files)", () => {
    const heads: [string, string | null][] = [
      ['Trans. Date', 'date'],
      ['Value Date', null],
      ['Remarks', 'narration'],
      ['Credits', 'credit'],
      ['Debits', 'debit'],
      ['Posted Date', 'date'],
      ['Description', 'narration'],
      ['Date Posted', 'date'],
      ['Tran Date', 'date'],
      ['Chq. No', 'reference'],
      ['Balance', 'balance'],
    ]
    for (const [h, f] of heads) expect(fieldOfHeading(h)).toBe(f)
  })
})

it('knows a cash deposit by its words', () => {
  expect(looksLikeCash('CASH DEP LEKKI BR')).toBe(true)
  expect(looksLikeCash('cash lodgement by ada')).toBe(true)
  expect(looksLikeCash('NIP/ADEBAYO T/PAYMENT')).toBe(false)
})
