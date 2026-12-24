import type { OverdueTotals, OwedRow } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { validateOwedSearch } from './owed-search'
import {
  nextDueBeyond,
  owedBadge,
  owedChips,
  owedCurrencyLine,
  owedLines,
  owedTotalsLine,
} from './owed-words'

const totals = (patch: Partial<OverdueTotals> = {}): OverdueTotals => ({
  amountNgnApprox: '0.00',
  approximate: false,
  buyers: 0,
  sales: 0,
  byCurrency: [],
  ...patch,
})

const row = (patch: Partial<OwedRow> = {}): OwedRow => ({
  subscriptionId: '01900000-0000-7000-8000-000000000001',
  number: 'SUB-0098',
  buyer: { id: '01900000-0000-7000-8000-000000000002', name: 'Tunde Bakare', hasEmail: true },
  unit: { id: '01900000-0000-7000-8000-000000000003', number: 'C-09' },
  project: { id: '01900000-0000-7000-8000-000000000004', name: 'Lekki Pearl' },
  entity: { id: '01900000-0000-7000-8000-000000000005', name: 'Lekki Pearl Estates Ltd' },
  currency: 'NGN',
  owed: '16800000.00',
  owedNgnApprox: '16800000.00',
  overdue: {
    amount: '12600000.00',
    amountNgnApprox: '12600000.00',
    rows: 3,
    oldestDueOn: '2026-10-09',
    days: 75,
    bucket: '61-90',
  },
  dueSoon: {
    amount: '4200000.00',
    amountNgnApprox: '4200000.00',
    rows: 1,
    firstDueOn: '2026-12-28',
  },
  nextDueOn: '2026-12-28',
  ...patch,
})

describe('Buyers who owe header', () => {
  it('leads with overdue and due this week, then what is owed in all and how many are late', () => {
    const line = owedTotalsLine({
      overdue: totals({ amountNgnApprox: '30100000.00', buyers: 9 }),
      dueSoon: totals({ amountNgnApprox: '12500000.00', buyers: 3 }),
    })
    expect(line).toBe(
      '₦30,100,000 overdue · ₦12,500,000 due this week · ₦42,600,000 owed in all · 9 buyers late',
    )
  })

  it('leaves out a part that is nothing, and the owed total with it', () => {
    expect(
      owedTotalsLine({ overdue: totals(), dueSoon: totals({ amountNgnApprox: '4200000.00' }) }),
    ).toBe('₦4,200,000 due this week')
  })

  it('marks foreign sales with ≈ and lists each currency', () => {
    const t = {
      overdue: totals({
        amountNgnApprox: '17604000.00',
        approximate: true,
        buyers: 2,
        byCurrency: [
          { currency: 'NGN', amount: '8000000.00', sales: 1 },
          { currency: 'GBP', amount: '4900.00', sales: 1 },
        ],
      }),
      dueSoon: totals({
        amountNgnApprox: '1000000.00',
        byCurrency: [{ currency: 'NGN', amount: '1000000.00', sales: 1 }],
      }),
    }
    expect(owedTotalsLine(t)).toMatch(
      /^≈ ₦17,604,000 overdue · ₦1,000,000 due this week · ≈ ₦18,604,000 owed in all/,
    )
    expect(owedCurrencyLine(t)).toBe('₦9,000,000.00 · £4,900.00')
  })
})

describe('Buyers who owe rows', () => {
  it('shows the overdue amount over what falls due this week', () => {
    expect(owedLines(row())).toEqual({
      main: '₦12,600,000.00',
      note: { amount: '+ ₦4,200,000.00', due: 'due 28 Dec' },
      ngn: null,
    })
    expect(owedBadge(row())).toEqual({ tone: 'rose', label: '61–90 days' })
  })

  it('reads amber Due this week for a buyer with nothing overdue, the amount first', () => {
    const soon = row({ overdue: null })
    expect(owedBadge(soon)).toEqual({ tone: 'amber', label: 'Due this week' })
    expect(owedLines(soon)).toMatchObject({
      main: '₦4,200,000.00',
      note: { amount: null, due: 'due 28 Dec' },
    })
    expect(nextDueBeyond(soon)).toBeNull()
    expect(nextDueBeyond(row({ nextDueOn: '2027-01-08' }))).toBe('8 Jan 2027')
  })

  it('puts the naira beside a foreign amount', () => {
    const lines = owedLines(row({ currency: 'GBP', owedNgnApprox: '9604000.00', dueSoon: null }))
    expect(lines.ngn).toBe('≈ ₦9,604,000')
  })

  it('counts the chips in the spec’s order', () => {
    expect(owedChips({ all: 3, overdue: 1, dueSoon: 2 }).map((c) => c.label)).toEqual([
      'Overdue · 1',
      'Due this week · 2',
      'All · 3',
    ])
  })
})

describe('Buyers who owe address', () => {
  it('ignores a sheet with no sale behind it, and unknown values', () => {
    expect(validateOwedSearch({ sheet: 'remind', show: 'late', sort: 'name' })).toEqual({
      show: undefined,
      q: undefined,
      sort: undefined,
      page: undefined,
      sheet: undefined,
      sale: undefined,
    })
  })
})
