import { describe, expect, it } from 'vitest'
import { overviewFixture } from '../sales.fixture'
import {
  chargeLine,
  columnDates,
  dayBefore,
  draftLine,
  percentShown,
  priceListsLine,
} from './price-words'

describe('price list words', () => {
  it('writes charges as the spec does', () => {
    expect(
      chargeLine({
        name: 'Legal fee',
        basis: 'percent',
        amount: null,
        percent: '5.0000',
        due: 'with_deposit',
      }),
    ).toBe('Legal fee · 5% · with the deposit')
    expect(
      chargeLine({
        name: 'Survey',
        basis: 'fixed',
        amount: '500000.00',
        percent: null,
        due: 'with_last_instalment',
      }),
    ).toBe('Survey · ₦500,000 · with the last instalment')
    expect(percentShown('2.5000')).toBe('2.5%')
  })

  it('dates a list until the next approved one takes over', () => {
    const columns = [
      {
        ...overviewFixture().columns[0],
        phase: 'superseded' as const,
        effectiveFrom: '2026-07-01',
      },
      { ...overviewFixture().columns[0], phase: 'current' as const, effectiveFrom: '2026-11-01' },
      ...overviewFixture().columns.slice(1),
    ].map((c, i) => ({ ...c, id: `${i}` })) as ReturnType<typeof overviewFixture>['columns']
    expect(columnDates(columns, 0)).toBe('1 Jul 2026 – 31 Oct 2026')
    expect(columnDates(columns, 1)).toBe('From 1 Nov 2026')
    expect(dayBefore('2027-03-01')).toBe('2027-02-28')
  })

  it('says a draft waits or was rejected, with the comment', () => {
    expect(
      draftLine({
        waiting: { requestId: 'r', waitingFor: 'Finance', isOwn: true },
        lastDecision: null,
      })?.text,
    ).toBe('Waiting for approval by Finance')
    expect(
      draftLine({
        waiting: null,
        lastDecision: {
          outcome: 'rejected',
          by: 'Aisha Bello',
          comment: 'Hold until the slab',
          at: '2026-12-01T00:00:00Z',
        },
      }),
    ).toEqual({ tone: 'rose', text: 'Rejected by Aisha Bello: Hold until the slab' })
    expect(draftLine({ waiting: null, lastDecision: null })).toBeNull()
  })

  it('names the current list under the title', () => {
    expect(priceListsLine('Victoria Gardens Phase 2', overviewFixture().columns)).toBe(
      'Victoria Gardens Phase 2 · Phase 2 prices · current from 1 Nov 2026',
    )
  })
})
