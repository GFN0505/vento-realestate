import { serve } from '@hono/node-server'
import { createApp } from '@/app'
import { pruneStaleDevices } from '@/auth/known-devices'
import { db, pool } from '@/db/client'
import { env } from '@/env'
import { logger } from '@/lib/logger'
import { once } from '@/lib/once'
import { preloadPlaces } from '@/lib/place'
import { startFeatureStore } from '@/platform/feature-store'

// The first snapshot loads before serving, so no request ever sees an empty one.
const features = await startFeatureStore(db, {
  refreshMs: env.FEATURE_SNAPSHOT_REFRESH_SECONDS * 1000,
})
const app = createApp({ db, features })

// JIT off for the app's connections (decision 0050): the pool asks for it at connect, but a
// pooler (pgbouncer) may drop startup options. Say so once, loudly, rather than run slow.
async function checkJit() {
  try {
    const { rows } = await pool.query<{ jit: string }>('show jit')
    if (rows[0]?.jit !== 'off') {
      logger.warn('postgres_jit_on', { hint: 'ALTER ROLE <app_role> SET jit = off (RUNBOOK §15)' })
    }
  } catch (error) {
    logger.warn('postgres_jit_check_failed', {
      reason: error instanceof Error ? error.name : 'unknown',
    })
  }
}
void checkJit()

// Approximate places (decision 0020): read in the background, so startup doesn't wait for a
// 120 MB file; sign-ins before it's ready simply show no place.
void preloadPlaces()

// Housekeeping that no request should pay for: browsers unseen for 90 days.
const PRUNE_EVERY_MS = 6 * 3600_000
async function prune() {
  try {
    const removed = await pruneStaleDevices(db)
    if (removed > 0) logger.info('known_devices_pruned', { removed })
  } catch (error) {
    logger.warn('known_devices_prune_failed', {
      reason: error instanceof Error ? error.name : 'unknown',
    })
  }
}
void prune()
const pruning = setInterval(() => void prune(), PRUNE_EVERY_MS)
pruning.unref()

const server = serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  logger.info('API listening', { port: info.port, env: env.NODE_ENV })
})

const SHUTDOWN_TIMEOUT_MS = 10_000

// Stop taking new requests, let in-flight ones finish, then close the database pool. Once only:
// Ctrl-C can deliver SIGINT twice (the terminal's and the one tsx watch forwards).
const shutdown = once(async (signal: string) => {
  logger.info('Shutting down', { signal })
  const forceExit = setTimeout(() => {
    logger.error('Shutdown timed out; exiting')
    process.exit(1)
  }, SHUTDOWN_TIMEOUT_MS)
  forceExit.unref()

  await new Promise<void>((resolve) => {
    server.close(() => resolve())
    if ('closeIdleConnections' in server) server.closeIdleConnections()
  })
  features.stop()
  clearInterval(pruning)
  await pool.end()
  process.exit(0)
})
process.on('SIGINT', () => void shutdown('SIGINT'))
process.on('SIGTERM', () => void shutdown('SIGTERM'))
