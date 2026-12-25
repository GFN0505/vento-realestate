import { describe, expect, it } from 'vitest'
import { isMonthEnd, listBooksInput, monthEndBefore, updateBooksInput } from './books'
import {
  importOpeningLinesInput,
  MAX_TRIAL_BALANCE_ROWS,
  openingLineInput,
  sendOpeningsInput,
  setOpeningLineInput,
  workedOutLinesInput,
} from './openings'
import { parseTrialBalanceRow, readAmount } from './trial-balance-import'
import {
  booksBeforeStartMessage,
  controlAccountMessage,
  openingsWaitingMessage,
  workedOutSkippedMessage,
} from './words'

// Hunting past the happy paths of the books and openings contracts (Finance slice 3 plan §4):
// the trial balance reader's boundaries, month-ends at leap years and year ends, input limits,
// and the words the server and the browser share. Pure functions, no clock.

const ID = '01a2a972-4003-7bf0-83ed-13261bcfb280'
const row = (cells: Partial<Parameters<typeof parseTrialBalanceRow>[0]> = {}) => ({
  row: 3,
  code: '6150',
  ...cells,
})
const problems = (r: ReturnType<typeof parseTrialBalanceRow>) =>
  r.ok ? [] : r.problems.map((p) => `${p.field}: ${p.message}`)

describe('reading amounts', () => {
  it('takes the largest numeric(14,2) amount and refuses one digit more', () => {
    expect(readAmount('999999999999.99')).toBe('999999999999.99')
    expect(readAmount('1000000000000')).toBeNull()
  })

  it('refuses signs, brackets, exponents, a third decimal and blanks', () => {
    for (const text of ['-1', '+1', '(500)', '1e3', '1.234', '.5', '5.', '', '  ', 'NaN', '₦']) {
      expect(readAmount(text), text).toBeNull()
    }
  })

  it('reads zero as 0.00 and strips ₦, commas and spaces', () => {
    expect(readAmount('0')).toBe('0.00')
    expect(readAmount('₦ 1,000 000.5')).toBe('1000000.50')
  })
})

describe('reading a trial balance row', () => {
  it('takes a credit beside a debit of zero, and refuses two zeros or two sides', () => {
    expect(parseTrialBalanceRow(row({ debit: '0.00', credit: '5' }))).toMatchObject({
      ok: true,
      value: { side: 'credit', ngn: '5.00' },
    })
    expect(problems(parseTrialBalanceRow(row({ debit: '0', credit: '0.00' })))).toEqual([
      'debit: Enter a debit or a credit',
    ])
    expect(problems(parseTrialBalanceRow(row({ debit: '1', credit: '1' })))).toEqual([
      'credit: Enter a debit or a credit, not both',
    ])
  })

  it('names the debit and the credit when both are unreadable', () => {
    const r = parseTrialBalanceRow(row({ debit: 'abc', credit: '-4' }))
    expect(problems(r).map((p) => p.split(':')[0])).toEqual(['debit', 'credit'])
  })

  it('checks the code shape, trimming spaces, and takes a bank child code', () => {
    for (const code of ['6150', ' 6150 ', '1100-01', '1100-001']) {
      expect(parseTrialBalanceRow(row({ code, debit: '1' })).ok, code).toBe(true)
    }
    for (const code of ['', '615', '61500', '1100-1', '1100-0001', 'abcd', '6150-']) {
      expect(parseTrialBalanceRow(row({ code, debit: '1' })).ok, code).toBe(false)
    }
  })

  it('reads dates as ISO or day/month/year, refusing impossible days and leap days off a leap year', () => {
    const foreign = (rateDate: string) =>
      parseTrialBalanceRow(
        row({
          debit: '1960.00',
          currencyAmount: '1',
          rate: '1960',
          rateDate,
          rateSource: 'manual',
        }),
      )
    expect(foreign('29/02/2028').ok).toBe(true)
    expect(foreign('2028-02-29').ok).toBe(true)
    expect(foreign('1/2/2026')).toMatchObject({
      ok: true,
      value: { foreign: { date: '2026-02-01' } },
    })
    for (const bad of [
      '29/02/2027',
      '2027-02-29',
      '2026-13-01',
      '2026-1-5',
      '31/04/2026',
      '',
      'today',
    ]) {
      expect(foreign(bad).ok, bad).toBe(false)
    }
  })

  it('rounds the naira half up to the kobo and refuses a kobo either way', () => {
    // £1,000.01 × ₦1,960.50 = ₦1,960,519.605
    const at = (debit: string) =>
      parseTrialBalanceRow(
        row({
          debit,
          currencyAmount: '1000.01',
          rate: '1960.5',
          rateDate: '2026-11-30',
          rateSource: 'Bank',
        }),
      )
    expect(at('1960519.61').ok).toBe(true)
    expect(problems(at('1960519.60'))).toEqual([
      'rate: 1000.01 at 1960.500000 is ₦1960519.61, not ₦1960519.60',
    ])
    expect(at('1960519.62').ok).toBe(false)
  })

  it('refuses a rate with more than 6 decimals, a zero rate and a thousands separator', () => {
    const withRate = (rate: string) =>
      parseTrialBalanceRow(
        row({
          debit: '1960',
          currencyAmount: '1',
          rate,
          rateDate: '2026-11-30',
          rateSource: 'cbn',
        }),
      )
    expect(withRate('1960.1234567').ok).toBe(false)
    expect(withRate('0').ok).toBe(false)
    expect(withRate('0.000000').ok).toBe(false)
    expect(withRate('1,960.50').ok).toBe(false)
    expect(withRate('1960.123456').ok).toBe(false) // 1 × 1960.123456 = ₦1960.12, not ₦1960.00
  })

  it('names every source word the way the screen does, case and spacing aside', () => {
    const source = (rateSource: string) => {
      const r = parseTrialBalanceRow(
        row({
          debit: '1960',
          currencyAmount: '1',
          rate: '1960',
          rateDate: '2026-11-30',
          rateSource,
        }),
      )
      return r.ok ? r.value.foreign?.source : null
    }
    expect([' CBN ', 'cbn official', 'CBN_OFFICIAL', 'Bank', 'MANUAL'].map(source)).toEqual([
      'cbn_official',
      'cbn_official',
      'cbn_official',
      'bank',
      'manual',
    ])
    expect(source('central bank')).toBeNull()
  })

  it('gives no value for a row with any problem, even a good foreign half', () => {
    const r = parseTrialBalanceRow(
      row({
        code: 'x',
        debit: '1960',
        currencyAmount: '1',
        rate: '1960',
        rateDate: '2026-11-30',
        rateSource: 'bank',
      }),
    )
    expect(r.ok).toBe(false)
  })

  it('keeps a blank project and memo as null, and a project name as typed', () => {
    const r = parseTrialBalanceRow(
      row({ debit: '1', project: '  Victoria Gardens  ', memo: '   ' }),
    )
    expect(r).toMatchObject({ ok: true, value: { project: 'Victoria Gardens', memo: null } })
  })
})

describe('month-ends', () => {
  it('knows leap years, century years and the year end', () => {
    expect(['2028-02-29', '2000-02-29', '2026-12-31', '2026-01-31'].map(isMonthEnd)).toEqual([
      true,
      true,
      true,
      true,
    ])
    // 1900 and 2100 are not leap years; 2100-02-28 is the end of February.
    expect(['2100-02-28', '2100-02-29', '2027-02-29', '2026-04-31'].map(isMonthEnd)).toEqual([
      true,
      false,
      false,
      false,
    ])
  })

  it('finds the month-end before a day, including the 1st, a leap March and January', () => {
    expect(monthEndBefore('2026-12-01')).toBe('2026-11-30')
    expect(monthEndBefore('2028-03-01')).toBe('2028-02-29')
    expect(monthEndBefore('2028-03-15')).toBe('2028-02-29')
    expect(monthEndBefore('2027-03-01')).toBe('2027-02-28')
    expect(monthEndBefore('2027-01-31')).toBe('2026-12-31')
  })
})

describe('books and openings inputs', () => {
  it('wants a change in books.update, a month-end, and a positive version', () => {
    expect(updateBooksInput.safeParse({ entityId: ID, version: 1 }).success).toBe(false)
    expect(
      updateBooksInput.safeParse({ entityId: ID, version: 0, vatOnCosts: 'claim_back' }).success,
    ).toBe(false)
    expect(
      updateBooksInput.safeParse({ entityId: ID, version: 1, ledgerStartOn: '2026-11-29' }).success,
    ).toBe(false)
    expect(
      updateBooksInput.safeParse({ entityId: ID, version: 1, vatOnCosts: 'ignore' }).success,
    ).toBe(false)
    expect(
      updateBooksInput.safeParse({ entityId: ID, version: 1, ledgerStartOn: '2026-11-30' }).success,
    ).toBe(true)
    expect(
      updateBooksInput.safeParse({ entityId: ID, version: 1, vatOnCosts: 'claim_back', extra: 1 })
        .success,
    ).toBe(false)
  })

  it('keeps the books list to 50 a page', () => {
    expect(listBooksInput.parse({}).pageSize).toBe(25)
    expect(listBooksInput.safeParse({ pageSize: 51 }).success).toBe(false)
    expect(listBooksInput.safeParse({ pageSize: 0 }).success).toBe(false)
    expect(
      workedOutLinesInput.safeParse({ entityId: ID, kind: 'buyer_money_held', pageSize: 51 })
        .success,
    ).toBe(false)
    expect(workedOutLinesInput.safeParse({ entityId: ID, kind: 'rent' }).success).toBe(false)
  })

  it('refuses a typed line of zero, a negative amount, a bad side and unknown keys', () => {
    const line = { accountId: ID, side: 'debit', amount: '10' }
    expect(openingLineInput.parse(line).amount).toBe('10.00')
    for (const bad of [
      { ...line, amount: '0' },
      { ...line, amount: '0.00' },
      { ...line, amount: '-1' },
      { ...line, amount: '1000000000000' },
      { ...line, side: 'both' },
      { ...line, fx: { rate: '0', source: 'bank', date: '2026-11-30' } },
      { ...line, fx: { rate: '1960', source: 'guess', date: '2026-11-30' } },
      { ...line, memo: 'x'.repeat(201) },
      { ...line, sale: ID },
    ]) {
      expect(openingLineInput.safeParse(bad).success, JSON.stringify(bad)).toBe(false)
    }
    expect(openingLineInput.parse({ ...line, memo: `  ${'x'.repeat(200)}  ` }).memo).toHaveLength(
      200,
    )
  })

  it('takes the line and version together, and no key beyond them', () => {
    const line = { accountId: ID, side: 'credit', amount: '1' }
    expect(setOpeningLineInput.safeParse({ entityId: ID, version: 1, line }).success).toBe(true)
    expect(setOpeningLineInput.safeParse({ entityId: ID, line }).success).toBe(false)
    expect(
      setOpeningLineInput.safeParse({ entityId: ID, version: 1, line, round: 2 }).success,
    ).toBe(false)
  })

  it('imports 1 to 2,000 rows and refuses none or one more', () => {
    const rows = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ row: i + 1, code: '6150', debit: '1' }))
    const input = (n: number) => ({ entityId: ID, version: 1, rows: rows(n) })
    expect(importOpeningLinesInput.safeParse(input(1)).success).toBe(true)
    expect(importOpeningLinesInput.safeParse(input(MAX_TRIAL_BALANCE_ROWS)).success).toBe(true)
    const none = importOpeningLinesInput.safeParse(input(0))
    const over = importOpeningLinesInput.safeParse(input(MAX_TRIAL_BALANCE_ROWS + 1))
    expect(none.success || over.success).toBe(false)
    expect(none.error?.issues[0]?.message).toBe('The file has no rows')
    expect(over.error?.issues[0]?.message).toBe('Import up to 2,000 rows at a time')
  })

  it('refuses a row with a cell too long, row 0 and an unknown column', () => {
    const base = { entityId: ID, version: 1 }
    for (const bad of [
      { row: 0, code: '6150' },
      { row: 1, code: '6150', debit: '1'.repeat(31) },
      { row: 1, code: 'x'.repeat(21) },
      { row: 1, code: '6150', memo: 'm'.repeat(201) },
      { row: 1, code: '6150', balance: '1' },
    ]) {
      expect(
        importOpeningLinesInput.safeParse({ ...base, rows: [bad] }).success,
        JSON.stringify(bad),
      ).toBe(false)
    }
  })

  it('trims the note on send, and refuses 501 characters', () => {
    expect(sendOpeningsInput.parse({ entityId: ID, version: 1, note: '  Checked  ' }).note).toBe(
      'Checked',
    )
    expect(
      sendOpeningsInput.safeParse({ entityId: ID, version: 1, note: 'n'.repeat(501) }).success,
    ).toBe(false)
    expect(
      sendOpeningsInput.safeParse({ entityId: ID, version: 1, note: 'n'.repeat(500) }).success,
    ).toBe(true)
  })
})

describe('the words', () => {
  it('names the company and the first day for the start refusal', () => {
    expect(booksBeforeStartMessage('Victoria Gardens Dev. Ltd', '1 Dec 2026')).toBe(
      'Books for Victoria Gardens Dev. Ltd in Vento Real Estate start on 1 Dec 2026. Date it later, or ask your accountant to adjust the opening balances.',
    )
  })

  it('says where each worked-out account’s figure comes from, and points trade payables at accruals', () => {
    expect(controlAccountMessage('2200', 'Buyer money held')).toContain('from your receipts')
    expect(controlAccountMessage('2210', 'Buyer charges held')).toContain('from your receipts')
    expect(controlAccountMessage('2220', 'Refunds payable')).toContain('from your refunds')
    expect(controlAccountMessage('2120', 'Goods received not billed')).toContain(
      'from your deliveries',
    )
    expect(controlAccountMessage('2100', 'Trade payables')).toContain('Use accrued expenses')
    expect(controlAccountMessage('1180', 'Paystack clearing')).toBe(
      "Paystack clearing is posted by Vento Real Estate, so it can't be typed into the opening balances.",
    )
  })

  it('says why each skipped worked-out row was left out', () => {
    expect(workedOutSkippedMessage('buyer_money_held')).toBe(
      'Worked out by Vento Real Estate from your receipts',
    )
    expect(workedOutSkippedMessage('buyer_charges_held')).toBe(
      'Worked out by Vento Real Estate from your receipts',
    )
    expect(workedOutSkippedMessage('refunds_payable')).toBe(
      'Worked out by Vento Real Estate from your refunds',
    )
    expect(workedOutSkippedMessage('goods_not_billed')).toBe(
      'Worked out by Vento Real Estate from your deliveries',
    )
  })

  it('says import or undo for the waiting refusal, and names the company', () => {
    expect(openingsWaitingMessage('Parkview Homes Ltd', false)).toContain('Import paid to date')
    expect(openingsWaitingMessage('Parkview Homes Ltd', true)).toContain('Undo this import')
    expect(openingsWaitingMessage('Parkview Homes Ltd', true)).toContain(
      'Opening balances for Parkview Homes Ltd',
    )
  })
})
