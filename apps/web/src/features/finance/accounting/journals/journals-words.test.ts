import { describe, expect, it } from 'vitest'
import { validateJournalsSearch } from './journals-search'
import {
  entryTitle,
  foreignText,
  fromSourceText,
  fxText,
  journalChips,
  linesRangeText,
  sideText,
} from './journals-words'

describe('Journals words', () => {
  it('counts each source chip in the period', () => {
    const chips = journalChips(
      {
        all: 1214,
        receipts: 120,
        refunds: 3,
        goods: 0,
        openings: 2,
        manual: 5,
      },
      { draft: 2, sent: 1 },
    )
    expect(chips.map((c) => c.label)).toEqual([
      'All · 1,214',
      'Drafts · 2',
      'Waiting for approval · 1',
      'Receipts · 120',
      'Refunds · 3',
      'Goods received · 0',
      'Opening balances · 2',
      'Manual · 5',
    ])
    expect(journalChips(undefined, undefined).map((c) => c.label)).toEqual([
      'All',
      'Drafts',
      'Waiting for approval',
      'Receipts',
      'Refunds',
      'Goods received',
      'Opening balances',
      'Manual',
    ])
  })

  it('names a side by its first account and how many others', () => {
    expect(sideText({ code: '2200', name: 'Buyer money held', more: 1 })).toBe(
      'Buyer money held +1',
    )
    expect(sideText({ code: '1100-01', name: 'Wema Bank ··6789', more: 0 })).toBe(
      'Wema Bank ··6789',
    )
  })

  it('says the entry, its source and its foreign money in plain words', () => {
    expect(entryTitle({ number: 'JE-0214', entryDate: '2026-12-12' })).toBe('JE-0214 · 12 Dec 2026')
    expect(fromSourceText('Receipt RCT-0031')).toBe('From receipt RCT-0031')
    expect(fromSourceText('Paystack settlement · 2 Jan 2027')).toBe(
      'From Paystack settlement · 2 Jan 2027',
    )
    expect(fromSourceText('Opening balances adjustment 2')).toBe(
      'From opening balances adjustment 2',
    )
    expect(foreignText([{ currency: 'GBP', amount: '12600.00' }])).toEqual(['£12,600.00'])
  })

  it('words a foreign line with its rate, and an adjustment line with none', () => {
    const fx = { rate: '1960.00', source: 'cbn_official', date: '2026-12-13' } as const
    expect(fxText('GBP', '-12600.00', fx)).toBe('£12,600.00 at ₦1,960.00 · CBN · 13 Dec 2026')
    expect(fxText('GBP', '0.00', fx)).toBe(
      'No currency amount (adjustment) · ₦1,960.00 · CBN · 13 Dec 2026',
    )
  })

  it('pages the lines of a long entry', () => {
    expect(linesRangeText(1, 100, 10214)).toBe('Lines 1–100 of 10,214')
    expect(linesRangeText(103, 100, 10214)).toBe('Lines 10,201–10,214 of 10,214')
  })
})

describe('Journals address', () => {
  it('reads what it can use and leaves the rest', () => {
    expect(
      validateJournalsSearch({
        from: '2026-12-01',
        to: '2026-12-25',
        source: 'receipts',
        q: ' RCT-0031 ',
        sort: 'posted',
        page: '2',
      }),
    ).toEqual({
      from: '2026-12-01',
      to: '2026-12-25',
      source: 'receipts',
      q: 'RCT-0031',
      sort: 'posted',
      page: 2,
    })
    expect(validateJournalsSearch({ source: 'manual' }).source).toBe('manual')
    expect(validateJournalsSearch({ source: 'payroll', sort: 'date', page: '1', q: 214 })).toEqual({
      from: undefined,
      to: undefined,
      source: undefined,
      q: '214',
      sort: undefined,
      page: undefined,
    })
  })

  it('ignores a period the wrong way round', () => {
    const s = validateJournalsSearch({ from: '2026-12-25', to: '2026-12-01' })
    expect(s.from).toBeUndefined()
    expect(s.to).toBeUndefined()
  })
})
