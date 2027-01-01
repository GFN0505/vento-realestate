import { describe, expect, it } from 'vitest'
import {
  balanceDetail,
  bankItemButton,
  bankItemWords,
  confirmAllText,
  confirmedText,
  confirmingText,
  importButton,
  likelyItem,
  lineAmountText,
  lineTone,
  periodText,
  previewStrip,
  recordable,
  tabEmptyText,
} from './statement-words'
import { differs, lineRow } from './statements.fixture'

describe('bank statement words', () => {
  it('names the bulk button and its progress the way the board does', () => {
    expect(confirmAllText(31, '96400000.00')).toBe('Confirm 31 exact matches · ₦96,400,000.00')
    expect(confirmAllText(1, '2479167.00')).toBe('Confirm 1 exact match · ₦2,479,167.00')
    expect(confirmingText(25, 31)).toBe('Confirming 25 of 31…')
    expect(confirmedText(29, 2, 2)).toBe('29 matched · 2 receipts issued and emailed · 2 skipped')
    expect(confirmedText(1, 0, 0)).toBe('1 matched')
  })

  it('shows money out with a minus sign, never a float', () => {
    expect(lineAmountText(lineRow())).toBe('₦2,479,167.00')
    expect(lineAmountText(lineRow({ direction: 'debit', amount: '2350.00' }))).toBe('−₦2,350.00')
  })

  it('says a period in as few words as it can', () => {
    expect(periodText('2026-12-01', '2026-12-31')).toBe('1–31 Dec 2026')
    expect(periodText('2026-11-25', '2026-12-31')).toBe('25 Nov – 31 Dec 2026')
    expect(periodText('2026-12-28', '2026-12-28')).toBe('28 Dec 2026')
  })

  it('explains a difference in the order a person clears it, moved items last', () => {
    expect(balanceDetail(differs, '2026-12-31')).toBe(
      'Statement to 31 Dec 2026 · bank ₦612,500,000.00 · books ₦612,454,950.00 · 6 lines to match · 1 debit to record · ₦50.00 dated 1 Jan 2027, after the statement',
    )
    expect(balanceDetail({ state: 'unavailable', words: 'Books not started' }, '2026-12-31')).toBe(
      'Books not started',
    )
  })

  it('counts the preview and the import button', () => {
    expect(previewStrip({ lines: 42, alreadyImported: 12, leftOut: 3 })).toBe(
      '42 lines · 12 lines already imported · 3 rows without an amount left out',
    )
    expect(importButton(1)).toBe('Import 1 line')
  })

  it('says what each bank item posts, in the line’s own money', () => {
    const charge = lineRow({ direction: 'debit', amount: '2350.00' })
    expect(bankItemWords('bank_charges', charge, 'Wema Bank ··6789')).toBe(
      'Records ₦2,350.00 bank charges from Wema Bank ··6789 on 28 Dec 2026',
    )
    expect(bankItemButton('wht_deducted', charge)).toBe('Record ₦2,350.00 WHT')
    expect(bankItemButton('interest_received', lineRow({ amount: '812.40' }))).toBe(
      'Record ₦812.40 interest',
    )
  })

  it('tones a line by what the rules found or what became of it', () => {
    expect(lineTone({ match: null, proposal: 'check' })).toBe('amber')
    expect(lineTone({ match: 'receipt_recorded', proposal: 'exact' })).toBe('emerald')
    expect(lineTone({ match: null, proposal: 'exact' })).toBe('blue')
  })
})

describe('what a line offers', () => {
  it('starts a bank item on the template the narration names', () => {
    const out = (narration: string) => likelyItem({ direction: 'debit', narration })
    expect(out('WHT ON INTEREST')).toBe('wht_deducted')
    expect(out('W.H.T DEDUCTION')).toBe('wht_deducted')
    expect(out('SMS ALERT CHARGES')).toBe('bank_charges')
    expect(likelyItem({ direction: 'credit', narration: 'INTEREST PAID' })).toBe(
      'interest_received',
    )
  })

  it('records nothing for money out in the opening balances or already clearing', () => {
    const debit = lineRow({ direction: 'debit', proposal: 'none' })
    expect(recordable(debit)).toBe(true)
    expect(recordable({ ...debit, proposal: 'before_start' })).toBe(false)
    expect(recordable({ ...debit, clearing: { draftId: debit.id, waiting: true, by: 'A' } })).toBe(
      false,
    )
  })

  it('says the exact matches are confirmed once they are', () => {
    const counts = { exact: 0, check: 2, unmatched: 0, debits: 0, done: 5 }
    expect(tabEmptyText('exact', counts)).toBe('All exact matches confirmed.')
    expect(tabEmptyText('exact', { ...counts, done: 0 })).toMatch(/^No exact matches/)
  })
})
