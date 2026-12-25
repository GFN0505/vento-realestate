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
