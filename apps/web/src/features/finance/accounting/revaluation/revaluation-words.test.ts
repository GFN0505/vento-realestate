import { describe, expect, it } from 'vitest'
import { entryLines } from './entry-lines'
import { preview, refundUnit, run, unit } from './revaluation.fixture'
import {
  dateOptionText,
  differenceText,
  lastRevaluedText,
  postButtonText,
  runMovedText,
  totalText,
  unchangedText,
} from './revaluation-words'

describe('revaluation words', () => {
  it('says a difference with its sign and the word, never colour alone', () => {
    expect(differenceText('189000.00')).toBe('+₦189,000.00 gain')
    expect(differenceText('-135000.00')).toBe('−₦135,000.00 loss')
    expect(differenceText('0.00')).toBe('No change')
    expect(differenceText('-0.01')).toBe('−₦0.01 loss')
  })

  it('names where the total goes, and the button the amount', () => {
    const to = '7110 FX gains and losses: unrealised'
    expect(totalText('54000.00', to)).toBe(`Gain ₦54,000.00 to ${to}`)
    expect(totalText('-52400.00', to)).toBe(`Loss ₦52,400.00 to ${to}`)
    expect(totalText('0.00', to)).toBe(`Net ₦0.00 to ${to}`)
    expect(postButtonText('54000.00')).toBe('Post ₦54,000.00 revaluation')
    expect(postButtonText('0.00')).toBe('Post revaluation')
  })

  it('labels dates, runs and the fold', () => {
    expect(dateOptionText({ on: '2026-09-30', kind: 'start', label: '', lastRun: null })).toBe(
      'At the start, 30 Sep 2026',
    )
    expect(dateOptionText({ on: '2026-10-31', kind: 'month_end', label: '', lastRun: run() })).toBe(
      '31 Oct 2026 · revalued',
    )
    expect(lastRevaluedText({ history: [run()] })).toBe(
      'Last revalued 31 Oct 2026 · JE-0231 by Tunde Ola',
    )
    expect(lastRevaluedText({ history: [] })).toBe('Not revalued yet')
    expect(runMovedText(run({ changed: 1 }))).toBe('1 balance · +₦54,000.00 gain')
    expect(unchangedText(4)).toBe('4 balances already at this rate')
  })
})

describe('the entry a preview posts', () => {
  it('debits a balance that goes up, credits one that goes down, and nets to the offset', () => {
    expect(entryLines(preview()).map((l) => [l.side, l.account, l.amount])).toEqual([
      ['Dr', '1150-02 Bank: Access GBP ··7890', '189000.00'],
      ['Cr', 'SUB-0007 · Refunds payable', '135000.00'],
      ['Cr', '7110 FX gains and losses: unrealised', '54000.00'],
    ])
  })

  it('leaves out balances already at the rate, and names the currency when more than one moves', () => {
    const usd = unit({
      key: 'bank:USD',
      currency: 'USD',
      accountLabel: '1150-03 Bank: USD',
      difference: '-500.00',
    })
    const lines = entryLines(
      preview({
        units: [unit({ difference: '0.00' }), refundUnit, usd],
        totals: [
          { currency: 'GBP', net: '-135000.00' },
          { currency: 'USD', net: '-500.00' },
        ],
      }),
    )
    expect(lines.map((l) => [l.side, l.account])).toEqual([
      ['Cr', 'SUB-0007 · Refunds payable'],
      ['Cr', '1150-03 Bank: USD'],
      ['Dr', '7110 FX gains and losses: unrealised · GBP'],
      ['Dr', '7110 FX gains and losses: unrealised · USD'],
    ])
  })
})
