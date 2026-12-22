/// <reference lib="webworker" />
import { cacheNames, isCacheableAsset, MATCH, staleCaches } from './cache-rules'
import { NAVIGATION_TIMEOUT_MS, RUNTIME_CACHE_LIMIT, routeFor } from './routing'

// Vento Real Estate's service worker (decision 0031), hand-written and built as a classic script
// by vite.sw.config.ts. scripts/sw-precache.mjs prepends the precache list: the app shell, Home,
// the diary form and everything they need, with a version hashed from their contents.
// Navigations go to the network first and fall back to the cached app; hashed assets are cache
// first. Nothing else is touched. Hosting serves /sw.js and /index.html with no-cache
// (docs/RUNBOOK.md), so a new build is found.

declare const self: ServiceWorkerGlobalScope & {
  __PRECACHE__?: { version: string; files: string[] }
}

const manifest = self.__PRECACHE__ ?? { version: 'dev', files: [] }
const { precache: PRECACHE, runtime: RUNTIME } = cacheNames(manifest.version)
const APP = '/index.html'

self.addEventListener('install', (event) => {
  // `reload`: straight from the server, never a stale copy from the browser's HTTP cache.
  const requests = [APP, ...manifest.files].map((url) => new Request(url, { cache: 'reload' }))
  event.waitUntil(caches.open(PRECACHE).then((cache) => cache.addAll(requests)))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const stale = staleCaches(await caches.keys(), manifest.version)
      await Promise.all(stale.map((name) => caches.delete(name)))
      await self.clients.claim()
    })(),
  )
})

// The page asks only when the person taps Reload on "A new version is ready".
self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') void self.skipWaiting()
})

async function trim(cache: Cache) {
  const keys = await cache.keys()
  await Promise.all(
    keys.slice(0, Math.max(0, keys.length - RUNTIME_CACHE_LIMIT)).map((k) => cache.delete(k)),
  )
}

async function asset(request: Request): Promise<Response> {
  const hit = await caches.match(request, MATCH)
  if (hit) return hit
  const response = await fetch(request)
  if (isCacheableAsset(response)) {
    const cache = await caches.open(RUNTIME)
    await cache.put(request, response.clone())
    void trim(cache)
  }
  return response
}

async function navigation(request: Request): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), NAVIGATION_TIMEOUT_MS)
  try {
    return await fetch(request, { signal: controller.signal })
  } catch {
    const app = await caches.match(APP, { ...MATCH, cacheName: PRECACHE })
    return app ?? Response.error()
  } finally {
    clearTimeout(timer)
  }
}

self.addEventListener('fetch', (event) => {
  const route = routeFor(event.request, self.location.origin)
  if (route === 'navigation') event.respondWith(navigation(event.request))
  else if (route === 'asset') event.respondWith(asset(event.request))
})
