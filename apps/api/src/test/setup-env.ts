import nodeHttp from 'node:http'
import nodeHttps from 'node:https'
import { syncBuiltinESMExports } from 'node:module'
import { loadLocalEnvFile } from '@/lib/repo-root'

// Tests always run against the separate test database, never development data.
loadLocalEnvFile(import.meta.dirname)

const testUrl = process.env.TEST_DATABASE_URL
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL is not set. Copy .env.example to .env and run pnpm db:up.')
}
// The schema is dropped and recreated per run, so refuse anything that isn't clearly a test database.
if (!new URL(testUrl).pathname.endsWith('_test')) {
  throw new Error(
    `TEST_DATABASE_URL must point at a database whose name ends in _test (got ${new URL(testUrl).pathname})`,
  )
}
process.env.DATABASE_URL = testUrl
// Keep test output readable; failures still show warnings and errors.
process.env.LOG_LEVEL = process.env.TEST_LOG_LEVEL ?? 'warn'
// Emails stay in memory, no per-IP limits between tests.
process.env.EMAIL_TRANSPORT = 'memory'
process.env.AUTH_RATE_LIMIT = 'off'
// Files stay in memory too (decision 0025); storage.s3.test.ts reaches the bucket on its own.
process.env.STORAGE_DRIVER = 'memory'
// Personal IDs (decision 0041): the tests' own key, never the local placeholder or a real one.
// k2 is current; pii.test.ts adds k1 behind it to test a rewrap.
process.env.PII_KEKS = 'k2:dmVudG8tdGVzdC1waWkta2VrLW5vdC1hLXNlY3JldCE='
// Ask never calls Claude from a test (decision 0069): empty, so the scripted mock answers and
// a key in the developer's .env (already loaded above, and never overridden by later loads) is
// ignored.
process.env.ANTHROPIC_API_KEY = ''
// Paystack (decision 0087): the app's default outside production is the in-process fake, and no
// test ever reaches the network. Any fetch to a host other than this machine fails, naming it,
// so a forgotten fake can't call api.paystack.co (or anything else) from CI. A test of the HTTP
// transport passes its own stubbed fetch.
process.env.PAYSTACK_TRANSPORT = 'fake'
process.env.PAYSTACK_LIVE_KEYS = 'off'
{
  const realFetch = globalThis.fetch
  const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])
  const hostOf = (input: Parameters<typeof fetch>[0]): string => {
    const url = typeof input === 'string' || input instanceof URL ? String(input) : input.url
    try {
      return new URL(url).hostname
    } catch {
      return ''
    }
  }
  globalThis.fetch = (input, init) => {
    const host = hostOf(input)
    if (!LOCAL.has(host)) {
      return Promise.reject(
        new Error(`A test tried to reach ${host || 'the network'}. Inject a fake PaystackGateway.`),
      )
    }
    return realFetch(input, init)
  }
  // The same refusal for anything that skips fetch (an SDK on node:http or node:https), so a new
  // transport can't reach the network either. syncBuiltinESMExports carries the swap to named
  // ESM imports (`import { request } from 'node:https'`).
  const requestHost = (args: unknown[]): string => {
    const first = args[0]
    if (typeof first === 'string' || first instanceof URL) {
      try {
        return new URL(String(first)).hostname
      } catch {
        return ''
      }
    }
    if (first && typeof first === 'object') {
      const o = first as { hostname?: unknown; host?: unknown }
      const named = o.hostname ?? o.host
      // No host means Node's default, this machine.
      return typeof named === 'string' ? named.replace(/:\d+$/, '') : 'localhost'
    }
    return 'localhost'
  }
  for (const mod of [nodeHttp, nodeHttps]) {
    for (const name of ['request', 'get'] as const) {
      const real = mod[name] as (...args: unknown[]) => unknown
      Object.assign(mod, {
        [name]: (...args: unknown[]) => {
          const host = requestHost(args)
          if (!LOCAL.has(host)) {
            throw new Error(`A test tried to reach ${host}. Inject a fake PaystackGateway.`)
          }
          return real.apply(mod, args)
        },
      })
    }
  }
  syncBuiltinESMExports()
}
