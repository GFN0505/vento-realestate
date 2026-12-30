import { describe, expect, it } from 'vitest'
import { paystackFailure } from '@/integrations/paystack/scripted'
import { backoffMs, isAccountLimit, MAX_ATTEMPTS, outcomeOf, throttleWaitMs } from './outcome'

// What a failed Paystack call does to a buyer's row and the run (plan §2 rule 12).

const NOW = new Date('2027-01-04T09:00:00.000Z')
const fresh = { attempts: 0, throttles: 0 }

describe('a Paystack failure', () => {
  it('holds the row and stops the run on a 401', () => {
    expect(outcomeOf(paystackFailure('rejected', 401), fresh, 'customer', NOW)).toEqual({
      change: { kind: 'hold' },
      control: { kind: 'key_rejected' },
    })
  })

  it('waits for Retry-After on a 429, else 30 s doubling to 10 minutes, without using a try', () => {
    expect(throttleWaitMs(0, 45)).toBe(45_000)
    expect([0, 1, 2, 3, 4, 5].map((n) => throttleWaitMs(n, undefined))).toEqual([
      30_000, 60_000, 120_000, 240_000, 480_000, 600_000,
    ])
    const o = outcomeOf(paystackFailure('limited', 429, 'x', 45), fresh, 'customer', NOW)
    expect(o.change).toEqual({
      kind: 'retry',
      attempts: 0,
      throttles: 1,
      nextAttemptAt: new Date(NOW.getTime() + 45_000),
    })
    expect(o.control).toEqual({ kind: 'pause', until: new Date(NOW.getTime() + 45_000) })
  })

  it('backs off 1, 2, 4 … 60 minutes on a 5xx or timeout, and fails on the 8th', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map((n) => backoffMs(n) / 60_000)).toEqual([
      1, 2, 4, 8, 16, 32, 60, 60,
    ])
    expect(
      outcomeOf(paystackFailure('unavailable', 503), { attempts: 0, throttles: 0 }, 'account', NOW)
        .change,
    ).toMatchObject({ kind: 'retry', attempts: 1 })
    // The company waits the row's back-off, 5 minutes at most.
    expect(
      outcomeOf(paystackFailure('unavailable', 503), { attempts: 6, throttles: 0 }, 'account', NOW)
        .control,
    ).toEqual({ kind: 'pause', until: new Date(NOW.getTime() + 5 * 60_000) })
    expect(
      outcomeOf(
        paystackFailure('unavailable', 0),
        { attempts: MAX_ATTEMPTS - 1, throttles: 0 },
        'account',
        NOW,
      ).change,
    ).toEqual({ kind: 'failed', failure: 'provider_error', message: null })
  })

  it('keeps Paystack’s words, cut to 200 characters, on a refusal', () => {
    const o = outcomeOf(paystackFailure('refused', 400, 'x'.repeat(250)), fresh, 'customer', NOW)
    expect(o.change).toMatchObject({ kind: 'failed', failure: 'provider_refused' })
    expect((o.change as { message: string }).message).toHaveLength(200)
    expect(o.control).toEqual({ kind: 'continue', refusal: 'x'.repeat(200) })
  })

  it('names the account limit on the account call only', () => {
    const words = 'You have reached the limit of dedicated accounts for your business'
    expect(isAccountLimit(words)).toBe(true)
    expect(isAccountLimit('Invalid phone number')).toBe(false)
    expect(outcomeOf(paystackFailure('refused', 400, words), fresh, 'account', NOW)).toMatchObject({
      change: { failure: 'account_limit' },
      control: { kind: 'account_limit' },
    })
    expect(
      outcomeOf(paystackFailure('refused', 400, words), fresh, 'customer', NOW).change,
    ).toMatchObject({ failure: 'provider_refused' })
  })
})
