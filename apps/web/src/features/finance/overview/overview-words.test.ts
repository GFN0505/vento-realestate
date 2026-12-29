import type { CollectedTile, MonthFigure, OverdueTotals, OwedTile } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import {
  cashWords,
  collectedWords,
  owedByCompany,
  owedWords,
  youOweByCompany,
  youOweWords,
} from './overview-words'

const month = (patch: Partial<MonthFigure> = {}): MonthFigure => ({
  amountNgn: '184000000.00',
  count: 23,
  heldNgn: '0.00',
  byCurrency: [{ currency: 'NGN', amount: '184000000.00', count: 23 }],
  ...patch,
})

const collected = (patch: Partial<CollectedTile> = {}): CollectedTile => ({
  thisMonth: month(),
  lastMonth: month({ amountNgn: '151000000.00', count: 19 }),
  byEntity: [],
  ...patch,
})

const totals = (patch: Partial<OverdueTotals> = {}): OverdueTotals => ({
  amountNgnApprox: '0.00',
  approximate: false,
  buyers: 0,
  sales: 0,
  byCurrency: [],
  ...patch,
})

const owed = (patch: Partial<OwedTile> = {}): OwedTile => ({
  amountNgnApprox: '42600000.00',
  approximate: false,
  byCurrency: [{ currency: 'NGN', amount: '42600000.00', sales: 11 }],
  overdue: totals({ amountNgnApprox: '30100000.00', buyers: 9, sales: 9 }),
  dueSoon: totals({ amountNgnApprox: '12500000.00', buyers: 3, sales: 3 }),
  buyersLate: 9,
  oldestBucket: '61-90',
  byEntity: [],
  ...patch,
})

describe('Collected this month', () => {
  it('says the month short, with the count and last month', () => {
    const words = collectedWords(collected())
    expect(words.value).toEqual({ short: '₦184m', exact: '₦184,000,000.00' })
    expect(words.lines).toEqual(['23 receipts · last month ₦151m'])
    expect(words.empty).toBe(false)
  })

  it('reads billions short too', () => {
    const words = collectedWords(collected({ thisMonth: month({ amountNgn: '1270000000.00' }) }))
    expect(words.value.short).toBe('₦1.27bn')
  })

  it('adds a line per foreign currency, and the held part only when some is held', () => {
    const words = collectedWords(
      collected({
        thisMonth: month({
          heldNgn: '6000000.00',
          byCurrency: [
            { currency: 'NGN', amount: '57350000.00', count: 3 },
            { currency: 'GBP', amount: '12600.00', count: 1 },
          ],
          count: 4,
        }),
      }),
    )
    expect(words.lines).toEqual([
      '4 receipts · last month ₦151m',
      '£12,600.00 · 1 receipt',
      '₦6m held for review',
    ])
  })

  it('says nothing is in yet, and keeps last month beside it', () => {
    const words = collectedWords(
      collected({ thisMonth: month({ amountNgn: '0.00', count: 0, byCurrency: [] }) }),
    )
    expect(words.empty).toBe(true)
    expect(words.value.short).toBe('₦0')
    expect(words.lines).toEqual(['No money in yet this month.', 'Last month ₦151m'])
  })
})

describe('Owed to you', () => {
  it('says how many buyers are late and the oldest bucket', () => {
    const words = owedWords(owed())
    expect(words.value).toEqual({ short: '₦42.6m', exact: '₦42,600,000.00' })
    expect(words.lines).toEqual([
      '₦30.1m overdue · ₦12.5m due this week',
      '9 buyers late · oldest 61–90 days',
    ])
  })

  it('marks a total with a foreign sale in it as about, with its currency line', () => {
    const words = owedWords(
      owed({
        approximate: true,
        byCurrency: [
          { currency: 'NGN', amount: '30000000.00', sales: 8 },
          { currency: 'GBP', amount: '4900.00', sales: 1 },
        ],
      }),
    )
    expect(words.value.short).toBe('≈ ₦42.6m')
    expect(words.value.exact).toBe('About ₦42,600,000.00')
    expect(words.lines).toContain('£4,900.00 · 1 sale')
  })

  it('says nobody is late when only instalments falling due are owed', () => {
    const words = owedWords(
      owed({ amountNgnApprox: '4200000.00', buyersLate: 0, oldestBucket: null, overdue: totals() }),
    )
    expect(words.lines).toEqual(['₦12.5m due this week', 'Nobody late'])
  })

  it('says plainly when nothing is owed', () => {
    const words = owedWords(owed({ amountNgnApprox: '0.00', buyersLate: 0, oldestBucket: null }))
    expect(words.empty).toBe(true)
    expect(words.lines).toEqual(['Nothing overdue or due this week.'])
  })

  it('lists each company with its own about mark', () => {
    const lines = owedByCompany(
      owed({
        byEntity: [
          {
            entityId: 'a',
            name: 'Lekki Pearl Estates Ltd',
            amountNgnApprox: '12600000.00',
            approximate: false,
          },
          {
            entityId: 'b',
            name: 'Parkview Residences SPV Ltd',
            amountNgnApprox: '9604000.00',
            approximate: true,
          },
        ],
      }),
    )
    expect(lines.map((l) => `${l.name} ${l.value.short}`)).toEqual([
      'Lekki Pearl Estates Ltd ₦12.6m',
      'Parkview Residences SPV Ltd ≈ ₦9.6m',
    ])
  })
})

describe('Cash', () => {
  const cash = {
    amountNgn: '612480150.00',
    accounts: 1,
    byCurrency: [
      { currency: 'NGN' as const, amount: '612480150.00', revaluedOn: null, laterBooked: false },
    ],
    byEntity: [],
    notStarted: [
      { entityId: 'p', name: 'Parkview Residences SPV Ltd' },
      { entityId: 'l', name: 'Lekki Pearl Estates Ltd' },
    ],
    unfinished: [
      {
        entityId: 'v',
        name: 'Victoria Gardens Dev. Ltd',
        state: 'posting' as const,
        done: 1,
        total: 2,
      },
    ],
  }

  it('counts accounts, names the books not started and the ones still posting', () => {
    const words = cashWords(cash)
    expect(words.value).toEqual({ short: '₦612m', exact: '₦612,480,150.00' })
    expect(words.lines).toEqual([
      '1 account',
      '2 companies’ books haven’t started',
      'Still posting for Victoria Gardens Dev. Ltd',
    ])
    expect(words.warnings).toEqual([])
  })
})

describe('You owe', () => {
  const tile = {
    amountNgn: '47900000.00',
    count: 3,
    dueThisWeek: { amountNgn: '47900000.00', count: 3 },
    overdue: { amountNgn: '0.00', count: 0 },
    dueLater: null,
    byEntity: [
      { entityId: 'a', name: 'Victoria Gardens Dev. Ltd', amountNgn: '47900000.00', count: 3 },
    ],
  }

  it('says what falls due this week, and the overdue only when some is', () => {
    const words = youOweWords(tile)
    expect(words.value.short).toBe('₦47.9m')
    expect(words.lines).toEqual(['3 bills due this week'])
    expect(youOweByCompany(tile)[0]?.value.short).toBe('₦47.9m')
  })

  it('names one overdue bill in the singular', () => {
    const words = youOweWords({
      ...tile,
      count: 1,
      dueThisWeek: { amountNgn: '0.00', count: 0 },
      overdue: { amountNgn: '8100000.00', count: 1 },
    })
    expect(words.lines).toEqual(['1 bill overdue · ₦8.1m'])
  })

  it('says so when nothing is due', () => {
    const words = youOweWords({
      ...tile,
      amountNgn: '0.00',
      count: 0,
      dueThisWeek: { amountNgn: '0.00', count: 0 },
      byEntity: [],
    })
    expect(words).toMatchObject({ empty: true, lines: ['No bills due this week or overdue.'] })
  })

  it('adds what the same bills owe after the week, in compact money', () => {
    const later = { amountNgn: '3700000.00', count: 2 }
    expect(youOweWords({ ...tile, dueLater: later }).lines).toEqual([
      '3 bills due this week',
      '₦3.7m more due later',
    ])
    const onlyLater = youOweWords({
      ...tile,
      amountNgn: '0.00',
      count: 0,
      dueThisWeek: { amountNgn: '0.00', count: 0 },
      dueLater: later,
      byEntity: [],
    })
    expect(onlyLater).toMatchObject({
      empty: true,
      lines: ['No bills due this week or overdue.', '₦3.7m more due later'],
    })
  })
})
