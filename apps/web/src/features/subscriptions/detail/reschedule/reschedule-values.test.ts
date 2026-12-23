import { buildReschedule, type RescheduleResult, type RescheduleRow } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { chidiStart, longStart, tundeStart } from './reschedule.fixture'
import {
  balanceInNaira,
  draftProblems,
  monthsOf,
  newRows,
  previewArgs,
  rateLine,
  requestInput,
  startDraft,
} from './reschedule-values'

const preview = (start = tundeStart(), months = '12', nextDueOn = '2027-02-01') =>
  buildReschedule(previewArgs(start, { months, nextDueOn }))

describe('startDraft', () => {
  it('opens on the server’s defaults: 7 months from 1 Jan 2027, more time asked', () => {
    expect(startDraft(tundeStart())).toEqual({
      months: '7',
      nextDueOn: '2027-01-01',
      reason: 'more_time',
      note: '',
    })
  })

  it('fills Ask again from the expired request, Why? included', () => {
    const again = { months: 12, nextDueOn: '2027-02-01', reason: 'catching_up', note: 'Bonus' }
    expect(startDraft(tundeStart({ again: again as never }))).toEqual({
      months: '12',
      nextDueOn: '2027-02-01',
      reason: 'catching_up',
      note: 'Bonus',
    })
  })
})

describe('the function’s input', () => {
  it('reads only whole numbers as months', () => {
    expect(monthsOf('12')).toBe(12)
    expect(monthsOf(' 7 ')).toBe(7)
    expect(monthsOf('')).toBeNaN()
    expect(monthsOf('1.5')).toBeNaN()
  })

  it('previews Tunde’s 12 months as instalments 6–17 of ₦2,450,000.00', () => {
    const r = preview()
    expect(r.totals?.regular).toBe('2450000.00')
    expect(r.rows.map((x) => x.instalmentNumber)).toEqual([
      6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17,
    ])
  })

  it('builds 60 rows well under 50 ms', () => {
    const start = longStart(60)
    const times: number[] = []
    for (let i = 0; i < 9; i++) {
      const t = performance.now()
      buildReschedule(previewArgs(start, { months: '60', nextDueOn: '2027-01-01' }))
      times.push(performance.now() - t)
    }
    times.sort((a, b) => a - b)
    expect(times[4]).toBeLessThan(50)
  })
})

describe('draftProblems', () => {
  it('puts the function’s errors at their fields and asks why', () => {
    const r = preview(tundeStart(), '61', '2026-12-01')
    expect(draftProblems({ ...startDraft(tundeStart()), months: '61' }, r)).toEqual({
      months: 'Pick 1 to 60 months.',
      nextDueOn: 'Pick today or a later date.',
      note: 'Say why, for the approvers.',
    })
  })

  it('says a date beyond 12 months by its last day', () => {
    const r = preview(tundeStart(), '12', '2027-12-21')
    expect(r.errors[0]?.message).toBe('Pick a date by 20 Dec 2027.')
  })

  it('has nothing to say on a good draft', () => {
    const draft = { ...startDraft(tundeStart()), months: '12', note: 'Salary delayed' }
    expect(draftProblems(draft, preview())).toEqual({})
  })
})

describe('requestInput', () => {
  it('sends what the sheet showed with the preview’s digest', () => {
    const start = tundeStart()
    const r = preview()
    const draft = { months: '12', nextDueOn: '2027-02-01', reason: 'more_time', note: ' Why ' }
    expect(requestInput(start, draft as never, r)).toEqual({
      subscriptionId: start.subscription.id,
      expectedVersion: 7,
      expectedReceived: '42600000.00',
      months: 12,
      nextDueOn: '2027-02-01',
      reason: 'more_time',
      note: 'Why',
      digest: r.digest,
    })
  })

  it('asks for approval on the balance in naira at the sale’s own rate', () => {
    expect(balanceInNaira(tundeStart())).toBe('29400000.00')
    expect(balanceInNaira(chidiStart())).toBe('38416000.00')
  })
})

describe('the new rows (table from 768 px, cards at 375 px)', () => {
  it('lists Chidi’s pound rows with whole-naira “≈ ₦” and the rate said once', () => {
    const rows = newRows(preview(chidiStart(), '9', '2027-06-14'))
    expect(rows).toHaveLength(9)
    expect(rows[0]).toMatchObject({
      label: 'Instalment 5',
      amount: '2178.00',
      currency: 'GBP',
      approx: '≈ ₦4,268,880',
      part: false,
    })
    expect(rows.at(-1)).toMatchObject({ label: 'Instalment 13', approx: '≈ ₦4,264,960' })
    expect(rateLine(chidiStart())).toBe('at ₦1,960/£, CBN')
    expect(rateLine(tundeStart())).toBeNull()
  })

  it('gives naira rows no “≈” line', () => {
    expect(newRows(preview())[0]?.approx).toBeUndefined()
  })
})

describe('a kept paid part among the new rows', () => {
  const row = (label: string, dueOn: string, part = false): RescheduleRow => ({
    kind: 'instalment',
    instalmentNumber: null,
    chargeId: null,
    splitFromRowId: null,
    label,
    dueOn,
    amount: '1000000.00',
    currency: 'NGN',
    amountNgn: '1000000.00',
    part,
  })
  const result = {
    rows: [
      row('Instalment 3', '2027-02-28', true),
      row('Instalment 4', '2026-12-30'),
      row('Instalment 5', '2027-01-30'),
      row('Instalment 6', '2027-02-28'),
    ],
  } as Pick<RescheduleResult, 'rows'> as RescheduleResult

  it('sorts by due date for display, keeping order on one date', () => {
    expect(newRows(result).map((r) => r.label)).toEqual([
      'Instalment 4',
      'Instalment 5',
      'Instalment 3',
      'Instalment 6',
    ])
  })

  it('says the part is paid', () => {
    const part = newRows(result).find((r) => r.part)
    expect(part?.partNote).toBe('part · paid')
  })

  it('leaves the function’s own order alone', () => {
    newRows(result)
    expect(result.rows[0]?.label).toBe('Instalment 3')
  })
})
