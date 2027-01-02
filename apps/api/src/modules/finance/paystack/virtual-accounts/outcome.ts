import type { VirtualAccountFailure } from '@vento/shared'
import { cutMessage, type GatewayFailure } from '@/integrations/paystack/gateway'

// What a failed Paystack call does to a buyer's row and to the company's run (plan §2 rule 12;
// decision 0088). Pure, so every branch is tested without a database. Product rules, each named
// once (plan Sources): 8 tries, 5 identical refusals, 30 s doubling to 10 minutes on 429, 1, 2,
// 4 … 60 minutes on a 5xx or timeout.

/** Tries that end in a 5xx or timeout before the row fails as `provider_error`. */
export const MAX_ATTEMPTS = 8
/** Identical refusals in a row that stop the company's runner and flag `refusing`. */
export const REFUSALS_TO_STOP = 5
const THROTTLE_FIRST_S = 30
const THROTTLE_MAX_S = 600
const BACKOFF_MAX_MIN = 60
/**
 * A 5xx or timeout pauses the whole company at most this long: the row backs off on its own
 * schedule, but one buyer's failing call shouldn't hold every other buyer for an hour.
 */
const COMPANY_PAUSE_MAX_MS = 5 * 60_000

/** What happens to the row. */
export type RowChange =
  /** Stays pending: tried again at `nextAttemptAt`. */
  | { kind: 'retry'; attempts: number; throttles: number; nextAttemptAt: Date }
  | { kind: 'failed'; failure: VirtualAccountFailure; message: string | null }
  /** Untouched (its lease released): the key was refused, nothing about the buyer. */
  | { kind: 'hold' }

/** What happens to the run. */
export type RunControl =
  /** Paystack answered: `refusal` holds its words when it refused, for the streak of 5. */
  | { kind: 'continue'; refusal: string | null }
  /** Settled without Paystack's say (no phone, a shared customer): the streak stays as it is. */
  | { kind: 'local' }
  /** 401: stop and flag the connection `key_rejected`. */
  | { kind: 'key_rejected' }
  /** Paystack's account limit: stop and flag `refusing` with the limit's words. */
  | { kind: 'account_limit' }
  /** 429 or Paystack down: stop, and every run of the company waits until `until`. */
  | { kind: 'pause'; until: Date }
  /** Vento Real Estate paused Paystack for the company mid-run (B6): stop, the rows stay pending. */
  | { kind: 'stopped' }

export type Outcome = { change: RowChange; control: RunControl }

/**
 * Paystack's refusal once the business has its maximum of dedicated accounts (1,000 by default).
 * *Unverified:* Paystack doesn't document the words; this matches "limit" in a refusal of the
 * account call, as the fake says it. A wrong guess fails safe: it reads as `provider_refused`,
 * and five in a row stop the runner anyway.
 */
export function isAccountLimit(message: string): boolean {
  return /\blimit\b/i.test(message)
}

/** 30 s, 60 s, 120 s … up to 10 minutes; Paystack's `Retry-After` when it sent one. */
export function throttleWaitMs(throttles: number, retryAfter: number | undefined): number {
  if (retryAfter !== undefined && retryAfter > 0) return Math.min(retryAfter, THROTTLE_MAX_S) * 1000
  return Math.min(THROTTLE_FIRST_S * 2 ** throttles, THROTTLE_MAX_S) * 1000
}

/** 1, 2, 4, 8, 16, 32, 60 minutes after the 1st … 7th failed try. */
export function backoffMs(attempts: number): number {
  return Math.min(2 ** Math.max(0, attempts - 1), BACKOFF_MAX_MIN) * 60_000
}

export function outcomeOf(
  f: GatewayFailure,
  row: { attempts: number; throttles: number },
  step: 'customer' | 'account',
  now: Date,
): Outcome {
  switch (f.kind) {
    case 'rejected':
      return { change: { kind: 'hold' }, control: { kind: 'key_rejected' } }
    case 'limited': {
      // Paystack's wait applies to the business, so the company waits as long as the row.
      const until = new Date(now.getTime() + throttleWaitMs(row.throttles, f.retryAfter))
      return {
        change: {
          kind: 'retry',
          attempts: row.attempts,
          throttles: Math.min(row.throttles + 1, 100),
          nextAttemptAt: until,
        },
        control: { kind: 'pause', until },
      }
    }
    case 'unavailable': {
      const attempts = row.attempts + 1
      const pause = {
        kind: 'pause' as const,
        until: new Date(now.getTime() + Math.min(backoffMs(attempts), COMPANY_PAUSE_MAX_MS)),
      }
      if (attempts >= MAX_ATTEMPTS) {
        return {
          change: { kind: 'failed', failure: 'provider_error', message: null },
          control: pause,
        }
      }
      return {
        change: {
          kind: 'retry',
          attempts,
          throttles: 0,
          nextAttemptAt: new Date(now.getTime() + backoffMs(attempts)),
        },
        control: pause,
      }
    }
    case 'not_found':
    case 'refused': {
      const message = cutMessage(f.message)
      if (step === 'account' && isAccountLimit(message)) {
        return {
          change: { kind: 'failed', failure: 'account_limit', message },
          control: { kind: 'account_limit' },
        }
      }
      return {
        change: { kind: 'failed', failure: 'provider_refused', message },
        control: { kind: 'continue', refusal: message },
      }
    }
  }
}
