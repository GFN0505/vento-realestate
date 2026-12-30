import type { TaxesDueTile } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { taxesDueByCompany, taxesDueWords } from './taxes-due-words'

const VG = '0193a000-0000-7000-8000-00000000a001'
const next = (patch: Partial<NonNullable<TaxesDueTile['next']>> = {}) => ({
  entityId: VG,
  month: '2026-12',
  authority: 'nrs' as const,
  state: null,
  authorityLabel: 'NRS',
  amountNgn: '892000.00',
  dueOn: '2027-01-21',
  overdue: false,
  ...patch,
})
const tile = (patch: Partial<TaxesDueTile> = {}): TaxesDueTile => ({
  next: next(),
  overdueNgn: '0.00',
  overdueCount: 0,
  moreNgn: '40000.00',
  lastRemittedOn: null,
  perCompany: [],
  ...patch,
})

describe('Taxes due next', () => {
  it('leads with the next due, by when, and what else is left', () => {
    expect(taxesDueWords(tile())).toEqual({
      value: { short: '₦892,000', exact: '₦892,000.00' },
      lines: ['WHT to NRS by 21 Jan 2027', '₦40,000 more due later'],
      alerts: [],
      empty: false,
    })
  })

  it('overdue reads as an alert with since when, and the total when more than one is', () => {
    const words = taxesDueWords(
      tile({
        next: next({ overdue: true, dueOn: '2026-12-21', amountNgn: '300000.00' }),
        overdueNgn: '500000.00',
        overdueCount: 2,
        moreNgn: '240000.00',
      }),
    )
    expect(words.alerts).toEqual([
      'WHT to NRS overdue since 21 Dec 2026',
      '₦500,000 overdue in all',
    ])
    // ₦240,000 other than next, of which ₦200,000 is overdue: ₦40,000 more not yet due.
    expect(words.lines).toEqual(['₦40,000 more due later'])
  })

  it('without a due-date rule, says the date isn’t set', () => {
    expect(taxesDueWords(tile({ next: next({ dueOn: null }), moreNgn: '0.00' })).lines).toEqual([
      'WHT to NRS, due date not set',
    ])
  })

  it('nothing left: says so with the last remittance', () => {
    expect(
      taxesDueWords(tile({ next: null, moreNgn: '0.00', lastRemittedOn: '2027-01-15' })),
    ).toEqual({
      value: { short: '₦0', exact: '₦0.00' },
      lines: ['Nothing to remit.', 'Last remitted 15 Jan 2027'],
      alerts: [],
      empty: true,
    })
  })

  it('lists each company’s WHT left under All companies', () => {
    expect(
      taxesDueByCompany(
        tile({
          perCompany: [
            {
              entityId: VG,
              name: 'Victoria Gardens Dev. Ltd',
              leftNgn: '892000.00',
              nextDueOn: '2027-01-21',
            },
          ],
        }),
      ),
    ).toEqual([
      {
        key: VG,
        name: 'Victoria Gardens Dev. Ltd',
        value: { short: '₦892,000', exact: '₦892,000.00' },
      },
    ])
  })
})
