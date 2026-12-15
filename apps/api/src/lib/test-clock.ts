import { assertLocalOnly } from '@/lib/local-only'

/*
 * A clock e2e can set per request, so time-bound rules (reminders' quiet hours in Lagos) are
 * tested on both sides whatever the hour the suite runs. Off unless TEST_CLOCK_HEADER=on, and
 * that is refused outright in production or against a database that isn't local (or CI's):
 * boot throws. When off, the header is ignored and every request gets the real clock.
 */

export const TEST_NOW_HEADER = 'x-vento-test-now'

/** Whether the header may set the clock; throws when the flag is on where it must never be. */
export function testClockEnabled(env: {
  TEST_CLOCK_HEADER: 'on' | 'off'
  NODE_ENV: string
  DATABASE_URL: string
  CI?: string | undefined
}): boolean {
  if (env.TEST_CLOCK_HEADER !== 'on') return false
  assertLocalOnly(env)
  return true
}

/** The request's clock: the header's instant when enabled and valid, else the real one. */
export function requestClock(headers: Headers, enabled: boolean): () => Date {
  if (!enabled) return () => new Date()
  const at = headers.get(TEST_NOW_HEADER)
  const ms = at ? Date.parse(at) : Number.NaN
  return Number.isNaN(ms) ? () => new Date() : () => new Date(ms)
}
