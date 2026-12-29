import type { SpentTile } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { spentByCompany, spentWords } from './spent-words'

const tile = (patch: Partial<SpentTile> = {}): SpentTile => ({
  amountNgn: '61200000.00',
  lastMonthNgn: '48000000.00',
  count: 14,
  whtNgn: '1200000.00',
  perCompany: [],
  ...patch,
})

describe('Spent this month', () => {
  it('reads the month with its payments, last month and the WHT kept back', () => {
    expect(spentWords(tile())).toEqual({
      value: { short: '₦61.2m', exact: '₦61,200,000.00' },
      lines: ['14 payments · last month ₦48m', '₦1.2m WHT kept back'],
      empty: false,
    })
  })

  it('says nothing was paid yet, with last month beside it', () => {
    expect(spentWords(tile({ amountNgn: '0.00', count: 0, whtNgn: '0.00' }))).toMatchObject({
      lines: ['Nothing paid on bills this month.', 'Last month ₦48m'],
      empty: true,
    })
  })

  it('words a month with more reversed than paid, never a bare minus', () => {
    const words = spentWords(tile({ amountNgn: '-13437500.00', count: 0, whtNgn: '-250000.00' }))
    expect(words.value).toEqual({
      short: '−₦13.4m',
      exact: '₦13,437,500.00 more reversed than paid',
    })
    expect(words.lines).toEqual(['More reversed than paid this month · last month ₦48m'])
  })

  it('lists each company under All companies', () => {
    const [line] = spentByCompany(
      tile({
        perCompany: [
          {
            entityId: '0193a000-0000-7000-8000-000000000101',
            name: 'Victoria Gardens Dev. Ltd',
            amountNgn: '20678000.00',
          },
        ],
      }),
    )
    expect(line).toMatchObject({ name: 'Victoria Gardens Dev. Ltd', value: { short: '₦20.7m' } })
  })
})
