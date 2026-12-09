import { env } from '@/env'

type Window = { count: number; resetAt: number }

/** Keys kept per limiter: past it the oldest windows go first, so memory and time stay bounded. */
export const MAX_LIMITER_KEYS = 20_000

/**
 * Fixed-window limiter in memory, for sign-in, token-gated procedures and the public price
 * sheet. One API instance today; move to the database or Redis when there are several.
 *
 * The map is capped: a new key evicts the oldest window (a Map keeps insertion order and a
 * window is re-inserted when it restarts), one deletion per insert, never a sweep. An attacker
 * filling it can only push out the oldest counters, and callers spend a key only after the
 * per-IP check has passed (the price sheet's per-token counter), so one address can't fill it.
 */
export function createRateLimiter(
  enabled = env.AUTH_RATE_LIMIT === 'on',
  maxKeys = MAX_LIMITER_KEYS,
) {
  const windows = new Map<string, Window>()
  return {
    /** Seconds to wait, or 0 when the call may go ahead. */
    hit(key: string, max: number, windowMs = 60_000): number {
      if (!enabled) return 0
      const now = Date.now()
      const current = windows.get(key)
      if (!current || current.resetAt <= now) {
        windows.delete(key)
        while (windows.size >= maxKeys) {
          const oldest = windows.keys().next().value
          if (oldest === undefined) break
          windows.delete(oldest)
        }
        windows.set(key, { count: 1, resetAt: now + windowMs })
        return 0
      }
      current.count += 1
      return current.count > max ? Math.ceil((current.resetAt - now) / 1000) : 0
    },
    /** Keys held now (tests and metrics). */
    get size(): number {
      return windows.size
    },
  }
}
export type RateLimiter = ReturnType<typeof createRateLimiter>
