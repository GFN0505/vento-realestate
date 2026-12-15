import { describe, expect, it } from 'vitest'
import { NOT_LOCAL_MESSAGE } from './local-only'
import { requestClock, TEST_NOW_HEADER, testClockEnabled } from './test-clock'

const LOCAL = 'postgres://vento:vento@localhost:5432/vento_e2e'
const TEN_AM_LAGOS = '2026-12-15T09:00:00Z'

describe('the e2e test clock', () => {
  it('is off unless TEST_CLOCK_HEADER=on', () => {
    expect(
      testClockEnabled({ TEST_CLOCK_HEADER: 'off', NODE_ENV: 'production', DATABASE_URL: LOCAL }),
    ).toBe(false)
    expect(
      testClockEnabled({ TEST_CLOCK_HEADER: 'on', NODE_ENV: 'development', DATABASE_URL: LOCAL }),
    ).toBe(true)
  })

  it('refuses the flag in production or against a database that isn’t local', () => {
    expect(() =>
      testClockEnabled({ TEST_CLOCK_HEADER: 'on', NODE_ENV: 'production', DATABASE_URL: LOCAL }),
    ).toThrow(NOT_LOCAL_MESSAGE)
    expect(() =>
      testClockEnabled({
        TEST_CLOCK_HEADER: 'on',
        NODE_ENV: 'development',
        DATABASE_URL: 'postgres://u:p@db.example.com:5432/vento',
      }),
    ).toThrow(NOT_LOCAL_MESSAGE)
  })

  it('ignores the header when the flag is off', () => {
    const headers = new Headers({ [TEST_NOW_HEADER]: TEN_AM_LAGOS })
    const before = Date.now()
    expect(requestClock(headers, false)().getTime()).toBeGreaterThanOrEqual(before)
  })

  it('takes the header’s instant when on, and the real clock for a bad or missing one', () => {
    expect(
      requestClock(new Headers({ [TEST_NOW_HEADER]: TEN_AM_LAGOS }), true)().toISOString(),
    ).toBe('2026-12-15T09:00:00.000Z')
    const before = Date.now()
    expect(
      requestClock(new Headers({ [TEST_NOW_HEADER]: 'soon' }), true)().getTime(),
    ).toBeGreaterThanOrEqual(before)
    expect(requestClock(new Headers(), true)().getTime()).toBeGreaterThanOrEqual(before)
  })
})
