import { addDays, lagosTodayIso } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { checkCall, promiseWindow } from './log-call-values'

const sale = '01900000-0000-7000-8000-000000000098'
const today = lagosTodayIso()

describe('Log call’s rules', () => {
  it('offers a promise date from today to 30 days ahead, a week ahead to start', () => {
    expect(promiseWindow('2026-12-15')).toEqual({
      min: '2026-12-15',
      max: '2027-01-14',
      suggested: '2026-12-22',
    })
  })

  it('asks what happened first', () => {
    expect(checkCall(sale, { outcome: '', promiseOn: '', note: '' })).toEqual({
      ok: false,
      problems: { outcome: 'Pick what happened' },
    })
  })

  it('needs the date for a promise, within 30 days', () => {
    const promise = (promiseOn: string) =>
      checkCall(sale, { outcome: 'promised_to_pay', promiseOn, note: '' })
    expect(promise('')).toMatchObject({
      problems: { promiseOn: 'Pick the date they promised to pay' },
    })
    expect(promise(addDays(today, -1))).toMatchObject({
      problems: { promiseOn: 'Pick a date in the next 30 days' },
    })
    expect(promise(addDays(today, 31))).toMatchObject({
      problems: { promiseOn: 'Pick a date in the next 30 days' },
    })
    expect(promise(addDays(today, 30))).toMatchObject({ ok: true })
  })

  it('sends no date with any other outcome, and no blank note', () => {
    const out = checkCall(sale, { outcome: 'no_answer', promiseOn: addDays(today, 3), note: '  ' })
    expect(out).toEqual({
      ok: true,
      input: { subscriptionId: sale, outcome: 'no_answer', note: undefined },
    })
  })

  it('keeps a note to 500 characters', () => {
    const out = checkCall(sale, { outcome: 'reached', promiseOn: '', note: 'a'.repeat(501) })
    expect(out).toMatchObject({ problems: { note: 'Use 500 characters or fewer' } })
  })
})
