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
    /**
     * Seconds to wait if `key` is already over `max`, without counting this call: for limits
     * that count only some outcomes (the Paystack webhook counts an address's failures).
     */
    peek(key: string, max: number): number {
      if (!enabled) return 0
      const now = Date.now()
      const current = windows.get(key)
      if (!current || current.resetAt <= now) return 0
      return current.count >= max ? Math.ceil((current.resetAt - now) / 1000) : 0
    },
    /** Off in development and e2e (every request comes from one address): per-address rules skip. */
    get enabled(): boolean {
      return enabled
    },
    /** Keys held now (tests and metrics). */
    get size(): number {
      return windows.size
    },
  }
}
export type RateLimiter = ReturnType<typeof createRateLimiter>

/** Expands "2001:db8::1" to its eight groups; null when it isn't an IPv6 address. */
function ipv6Groups(ip: string): string[] | null {
  const bare = ip.replace(/^\[|\]$/g, '').split('%')[0] ?? ''
  if (!bare.includes(':')) return null
  // An IPv4 tail ("::ffff:1.2.3.4") counts as two groups.
  const v4 = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(bare)
  const text = v4
    ? bare.replace(
        v4[0],
        [v4[1], v4[2], v4[3], v4[4]]
          .map((n) => Number(n).toString(16).padStart(2, '0'))
          .join('')
          .replace(/^(.{4})(.{4})$/, '$1:$2'),
      )
    : bare
  const [head = '', tail, extra] = text.split('::')
  if (extra !== undefined) return null
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const missing = 8 - left.length - right.length
  if (tail === undefined ? missing !== 0 : missing < 0) return null
  const groups = [...left, ...Array<string>(Math.max(0, missing)).fill('0'), ...right]
  return groups.every((g) => /^[0-9a-f]{1,4}$/i.test(g))
    ? groups.map((g) => g.toLowerCase().padStart(4, '0'))
    : null
}

/**
 * The key a per-address limit counts under: an IPv4 address as is, an IPv6 address by its /64
 * (one subscriber gets a whole /64, so counting single addresses would let one phone rotate
 * through billions of them). An IPv4-mapped IPv6 address counts as its IPv4 address.
 */
export function addressKey(ip: string | null): string {
  if (!ip) return 'unknown'
  const groups = ipv6Groups(ip)
  if (!groups) return ip
  if (groups.slice(0, 5).every((g) => g === '0000') && groups[5] === 'ffff') {
    const [a = '0', b = '0'] = [groups[6], groups[7]]
    return [a.slice(0, 2), a.slice(2), b.slice(0, 2), b.slice(2)]
      .map((h) => String(Number.parseInt(h, 16)))
      .join('.')
  }
  return `${groups.slice(0, 4).join(':')}::/64`
}
