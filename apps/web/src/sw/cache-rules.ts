// The service worker's cache rules (decision 0031), kept pure so they can be unit-tested.

const PRECACHE_PREFIX = 'vento-precache-'
const RUNTIME_PREFIX = 'vento-runtime'

/** Both caches carry the build's version, so a new build never serves an old one's files. */
export function cacheNames(version: string) {
  return { precache: `${PRECACHE_PREFIX}${version}`, runtime: `${RUNTIME_PREFIX}-${version}` }
}

/** Caches an older build left behind (including the unversioned `vento-runtime`). */
export function staleCaches(names: readonly string[], version: string): string[] {
  const current = cacheNames(version)
  return names.filter(
    (name) =>
      (name.startsWith(PRECACHE_PREFIX) && name !== current.precache) ||
      (name.startsWith(RUNTIME_PREFIX) && name !== current.runtime),
  )
}

/**
 * Only a real build file is kept: a 2xx that isn't HTML. A host that answers a missing
 * `/assets/` file with the app's index.html (or an error page) must never be cached under it.
 */
export function isCacheableAsset(response: {
  status: number
  headers: { get(name: string): string | null }
}): boolean {
  if (response.status < 200 || response.status > 299) return false
  const type = response.headers.get('content-type') ?? ''
  return !type.toLowerCase().includes('text/html')
}

/**
 * Cache lookups ignore `Vary`. The server sends `Vary: Origin`, and the page's module scripts and
 * stylesheets (`crossorigin`) carry an Origin header the precache requests didn't, so a lookup
 * that honoured Vary missed them and the app opened blank with no signal. Every cached file is
 * same-origin and content-hashed, so the Origin can't change what it holds.
 */
export const MATCH: CacheQueryOptions = { ignoreVary: true }
