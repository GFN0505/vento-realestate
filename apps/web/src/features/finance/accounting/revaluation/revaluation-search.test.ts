import { describe, expect, it } from 'vitest'
import { company, RATE_30_OCT, run } from './revaluation.fixture'
import { dateOf, nextToRevalue, picksOf, validateRevaluationSearch } from './revaluation-search'

describe("Revaluation's address", () => {
  it('reads the date, the picked rates and a sheet with what it needs', () => {
    const s = validateRevaluationSearch({
      on: '2026-10-31',
      gbp: RATE_30_OCT,
      usd: 'not-an-id',
      sheet: 'add',
      currency: 'GBP',
    })
    expect(s).toMatchObject({ on: '2026-10-31', gbp: RATE_30_OCT, usd: undefined, sheet: 'add' })
    expect(picksOf(s)).toEqual([{ currency: 'GBP', rateId: RATE_30_OCT }])
  })

  it('drops a sheet that is missing its part, and parts with no sheet', () => {
    expect(validateRevaluationSearch({ sheet: 'run' }).sheet).toBeUndefined()
    expect(validateRevaluationSearch({ sheet: 'add' }).sheet).toBeUndefined()
    expect(validateRevaluationSearch({ currency: 'GBP', run: RATE_30_OCT })).toMatchObject({
      currency: undefined,
      run: undefined,
    })
    expect(validateRevaluationSearch({ on: '2026-02-30' }).on).toBeUndefined()
  })

  it('opens on the oldest month-end not revalued yet, else the latest', () => {
    expect(nextToRevalue(company())).toBe('2026-10-31')
    const done = company({
      dates: [
        {
          on: '2026-11-30',
          kind: 'month_end',
          label: '30 Nov 2026',
          lastRun: run({ on: '2026-11-30' }),
        },
        { on: '2026-10-31', kind: 'month_end', label: '31 Oct 2026', lastRun: run() },
      ],
    })
    expect(nextToRevalue(done)).toBe('2026-11-30')
    expect(nextToRevalue(company({ dates: [] }))).toBeNull()
  })

  it('keeps a month-end or the start from the address, and ignores any other day', () => {
    const c = company()
    expect(dateOf({ on: '2026-08-31' }, c)).toBe('2026-08-31')
    expect(dateOf({ on: '2026-09-30' }, c)).toBe('2026-09-30')
    expect(dateOf({ on: '2026-10-15' }, c)).toBe('2026-10-31')
  })
})
