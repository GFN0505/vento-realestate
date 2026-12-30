// The service worker's routing table (decision 0031), kept pure so it can be unit-tested.
// The API, auth, health and the staff console are never served or cached by the worker, nor are
// the public pages the API draws (the price sheet `/p/…`, the application form `/apply/…` and the
// card payment link `/pay/…`): a token-bearing page must never sit in a cache.

export type SwRoute = 'bypass' | 'navigation' | 'asset'

const NEVER = ['/rpc', '/api', '/health', '/console', '/p', '/apply', '/pay']

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`)

export function routeFor(
  request: { method: string; url: string; mode: string },
  origin: string,
): SwRoute {
  if (request.method !== 'GET') return 'bypass'
  const url = new URL(request.url)
  if (url.origin !== origin) return 'bypass'
  if (NEVER.some((prefix) => under(url.pathname, prefix))) return 'bypass'
  if (request.mode === 'navigate') return 'navigation'
  // Hashed build files never change under the same name: cache first.
  if (url.pathname.startsWith('/assets/')) return 'asset'
  return 'bypass'
}

/** Keeps the runtime cache bounded: the oldest entries go first. */
export const RUNTIME_CACHE_LIMIT = 150
/** A navigation waits this long for the network before the cached app opens. */
export const NAVIGATION_TIMEOUT_MS = 4000
