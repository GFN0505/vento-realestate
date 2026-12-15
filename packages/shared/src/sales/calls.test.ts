import { describe, expect, it } from 'vitest'
import { auditWhat } from '../audit/labels'
import { addDays, lagosTodayIso } from '../projects/days'
import { logCallInput, promiseDateFits } from './calls-schema'
import { listOverdueInput } from './overdue-schema'

// Sales slice 7 (plan §8, shared): the Log call sheet's rules (question 10) and the Overdue
// buyers list's input.

const SUB = '01900000-0000-7000-8000-0000000000a1'
const today = lagosTodayIso()

function messages(input: unknown): string[] {
  const r = logCallInput.safeParse(input)
  return r.success ? [] : r.error.issues.map((i) => i.message)
}

describe('logCallInput', () => {
  it('accepts a promise from today to 30 days ahead', () => {
    for (const d of [0, 1, 30]) {
      expect(
        messages({ subscriptionId: SUB, outcome: 'promised_to_pay', promiseOn: addDays(today, d) }),
      ).toEqual([])
    }
  })

  it('asks for the date when they promised to pay', () => {
    expect(messages({ subscriptionId: SUB, outcome: 'promised_to_pay' })).toEqual([
      'Pick the date they promised to pay',
    ])
  })

  it('refuses a promise in the past or 31 days out', () => {
    for (const d of [-1, 31]) {
      expect(
        messages({ subscriptionId: SUB, outcome: 'promised_to_pay', promiseOn: addDays(today, d) }),
      ).toEqual(['Pick a date in the next 30 days'])
    }
  })

  it('refuses a date on any other outcome, disputes included', () => {
    expect(messages({ subscriptionId: SUB, outcome: 'disputes', promiseOn: today })).toEqual([
      'Only a promise to pay has a date',
    ])
  })

  it('treats a blank note as none and caps a note at 500 characters', () => {
    const parsed = logCallInput.parse({ subscriptionId: SUB, outcome: 'reached', note: '  ' })
    expect(parsed.note).toBeUndefined()
    expect(messages({ subscriptionId: SUB, outcome: 'no_answer', note: 'x'.repeat(501) })).toEqual([
      'Use 500 characters or fewer',
    ])
  })

  it('counts the window from the day given', () => {
    expect(promiseDateFits('2026-12-15', '2026-12-15')).toBe(true)
    expect(promiseDateFits('2027-01-14', '2026-12-15')).toBe(true)
    expect(promiseDateFits('2027-01-15', '2026-12-15')).toBe(false)
    expect(promiseDateFits('2026-12-14', '2026-12-15')).toBe(false)
  })
})

describe('listOverdueInput', () => {
  it('sorts oldest first by default and takes the bucket chips', () => {
    expect(listOverdueInput.parse({ bucket: '61-90' })).toMatchObject({
      page: 1,
      pageSize: 25,
      sort: 'oldest',
      bucket: '61-90',
    })
    expect(listOverdueInput.safeParse({ bucket: '0-30' }).success).toBe(false)
  })
})

describe('the call in the audit trail', () => {
  it('reads the outcome and the promised date, never the note', () => {
    expect(
      auditWhat('sales.call.logged', {
        targetLabel: 'SUB-0098',
        metadata: { outcome: 'promised_to_pay', promiseOn: '2026-12-20' },
      }),
    ).toBe('Logged a call · Promised to pay on 20 Dec 2026 · SUB-0098')
  })
})
