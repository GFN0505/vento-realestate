import { getConnInfo } from '@hono/node-server/conninfo'
import { ORPCError, onError } from '@orpc/server'
import { RPCHandler } from '@orpc/server/fetch'
import { ResponseHeadersPlugin } from '@orpc/server/plugins'
import { AUTH_BASE_PATH, errorMap, errorReference } from '@vento/shared'
import { type Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { compress } from 'hono/compress'
import { requestId } from 'hono/request-id'
import { secureHeaders } from 'hono/secure-headers'
import { type Auth, createAuth } from '@/auth/auth'
import { applySessionPolicy } from '@/auth/session-policy'
import type { BaseContext } from '@/context'
import type { Db } from '@/db/client'
import { createMailer, type Mailer } from '@/email/mailer'
import { env } from '@/env'
import { isFakeTransport } from '@/integrations/paystack/fake'
import { fakeCheckoutRoutes } from '@/integrations/paystack/fake-checkout.routes'
import type { PaystackTransport } from '@/integrations/paystack/gateway'
import { createPaystack } from '@/integrations/paystack/transport'
import { paystackWebhookRoutes } from '@/integrations/paystack/webhook'
import { CLIENT_IP_HEADER, maskIp, resolveClientIp, userAgentLabel } from '@/lib/client-ip'
import { isCrossSite } from '@/lib/csrf'
import { errorSummary } from '@/lib/error-summary'
import { logger } from '@/lib/logger'
import { createRateLimiter, type RateLimiter } from '@/lib/rate-limit'
import type { MinimumSpeed } from '@/lib/read-limited'
import { requestScope, runWithRequestScope } from '@/lib/request-scope'
import type { Semaphore } from '@/lib/semaphore'
import {
  CONSOLE_ON_ADMIN_HOST,
  hasSessionCookie,
  kindFitsSurface,
  originFor,
  type Surface,
  surfaceOf,
  surfaceRefuses,
  withoutSessionCookie,
} from '@/lib/surface'
import { requestClock, testClockEnabled } from '@/lib/test-clock'
import { paystackDepsOf } from '@/modules/finance/paystack/connections'
import { processEvent } from '@/modules/finance/paystack/money/events'
import { checkHealth } from '@/modules/health/health.service'
import { type FeatureStore, liveFeatureStore } from '@/platform/feature-store'
import { applicationRoutes } from '@/public/application.routes'
import { payRoutes } from '@/public/pay.routes'
import type { ProofSlots } from '@/public/pay-proof-slots'
import { loggedPath, priceSheetRoutes } from '@/public/price-sheet.routes'
import { appRouter, consoleSurfaceRouter } from '@/router'
import { createStorage, type Storage } from '@/storage'

export type AppDeps = {
  db: Db
  mailer?: Mailer
  storage?: Storage
  /** Paystack (decision 0087): from PAYSTACK_TRANSPORT by default; tests pass a scripted one. */
  paystack?: PaystackTransport
  /**
   * What the webhook does with a new event after its 200 (Finance slice 12): settles it in this
   * process by default. Tests on one rolled-back transaction pass their own (or null, none), so
   * no work runs on that transaction behind the test.
   */
  webhookFollowUp?: ((organizationId: string, eventId: string) => void) | null
  /** The app surface's Better Auth instance (decision 0067). */
  auth?: Auth
  /** The console surface's instance: its own cookies, origin and passkey relying party. */
  consoleAuth?: Auth
  /** Whether the surface rules refuse; defaults to CONSOLE_ON_ADMIN_HOST (lib/surface.ts). */
  consoleOnAdminHost?: boolean
  rateLimiter?: RateLimiter
  /**
   * The public pages' limiter (/p and /apply): its own map, so traffic there can't evict sign-in
   * and RPC counters. Defaults to `rateLimiter` when a test passes one, else a new instance.
   */
  publicRateLimiter?: RateLimiter
  /** The server passes its refreshing store; tests default to one that reads on every call. */
  features?: FeatureStore
  /** The public price sheet's PDF render cap; tests pass their own. */
  pdfSlots?: Semaphore
  /** The public application form's submits in flight per instance; tests pass their own. */
  submitSlots?: Semaphore
  /** How long the form's POST body may take to arrive; tests pass a short one. */
  applyBodyDeadlineMs?: number
  /** The e2e clock header (lib/test-clock.ts); defaults to TEST_CLOCK_HEADER, checked at boot. */
  testClock?: boolean
  /**
   * The pay page's work after its answer (a card receipt's PDF and email): run in this process by
   * default; tests collect it, to await it before their transaction rolls back.
   */
  payAfterResponse?: (work: () => Promise<void>) => void
  /** How long the pay page's callback waits for Paystack; tests pass a short one. */
  payFinishBudgetMs?: number
  /** Pay's wait for Paystack to start a checkout (plan §8.9): tests pass a short one. */
  payStartBudgetMs?: number
  /** "I've sent it" with a file: the slowest it may arrive (B3b); tests pass a quicker window. */
  payProofSpeed?: MinimumSpeed
  /** Files on "I've sent it" (S-M3): `TRANSFER_PROOF_UPLOADS` unless a test says. */
  payProofUploads?: boolean
  /** The upload slots "I've sent it" shares; tests pass their own. */
  payProofSlots?: ProofSlots
}

function socketAddress(c: Context): string | undefined {
  try {
    return getConnInfo(c).remote.address
  } catch {
    // app.request() in tests has no socket.
    return undefined
  }
}

/** Request headers with our client-IP header set from a trusted source, never from the client. */
function trustedHeaders(c: Context): Headers {
  const headers = new Headers(c.req.raw.headers)
  headers.delete(CLIENT_IP_HEADER)
  const ip = requestScope().ip
  if (ip) headers.set(CLIENT_IP_HEADER, ip)
  return headers
}

/**
 * An error that is an answer, not an incident: any 4xx, and any 5xx the shared error map defines
 * with that status (a provider that didn't answer is a 503 the screen explains), except the 500
 * itself, which always gets a fresh reference.
 */
function isAnswer(error: unknown): error is ORPCError<string, unknown> {
  if (!(error instanceof ORPCError)) return false
  if (error.status < 500) return true
  if (error.code === 'INTERNAL_SERVER_ERROR' || !Object.hasOwn(errorMap, error.code)) return false
  const defined: { status?: number } = errorMap[error.code as keyof typeof errorMap]
  return defined.status === error.status
}

/** The same error handling for both surfaces' procedure handlers (exported for the log tests). */
export function rpcHandler(
  router: ConstructorParameters<typeof RPCHandler<BaseContext>>[0],
): RPCHandler<BaseContext> {
  return new RPCHandler(router, {
    plugins: [new ResponseHeadersPlugin()],
    // Inside the procedure call, so the converted error is checked against the shared error map.
    clientInterceptors: [
      async ({ next }) => {
        try {
          return await next()
        } catch (error) {
          // Expected errors (validation, not found, forbidden, provider down) are answers.
          if (isAnswer(error)) throw error
          const { requestId } = requestScope()
          const reference = errorReference(requestId, new Date())
          logger.error('Unhandled procedure error', {
            requestId,
            reference,
            ...errorSummary(error),
          })
          throw new ORPCError('INTERNAL_SERVER_ERROR', {
            status: 500,
            message: 'Something went wrong on our side',
            data: { reference },
          })
        }
      },
    ],
    interceptors: [
      onError((error) => {
        // Failures outside a procedure call (rare); procedure failures were logged above.
        if (isAnswer(error) || (error instanceof ORPCError && error.data?.reference)) return
        logger.error('Unhandled RPC error', {
          requestId: requestScope().requestId,
          ...errorSummary(error),
        })
      }),
    ],
  })
}

export function createApp(deps: AppDeps): Hono {
  const { db } = deps
  const mailer = deps.mailer ?? createMailer(env)
  const storage = deps.storage ?? createStorage(env)
  const paystack = deps.paystack ?? createPaystack(env)
  const consoleOnAdminHost = deps.consoleOnAdminHost ?? CONSOLE_ON_ADMIN_HOST
  const features = deps.features ?? liveFeatureStore(db)
  // One instance per surface over the same identity tables, each with its own hooks (plan §7).
  const auths: Record<Surface, Auth> = {
    app: deps.auth ?? createAuth({ db, mailer, surface: 'app', consoleOnAdminHost }),
    console: deps.consoleAuth ?? createAuth({ db, mailer, surface: 'console', consoleOnAdminHost }),
  }
  const rateLimiter = deps.rateLimiter ?? createRateLimiter()
  const publicRateLimiter = deps.publicRateLimiter ?? deps.rateLimiter ?? createRateLimiter()
  // Throws at boot when TEST_CLOCK_HEADER=on in production or against a non-local database.
  const testClock = deps.testClock ?? testClockEnabled({ ...env, CI: process.env.CI })

  // The console router isn't mounted on the app surface's handler after the cutover, nor any
  // customer procedure on the console's: a call there gets oRPC's "no such route" (decision 0067).
  const rpc: Record<Surface, RPCHandler<BaseContext>> = {
    app: rpcHandler(appRouter),
    console: rpcHandler(consoleSurfaceRouter),
  }

  const app = new Hono()
  // Always our own id: a client-chosen one could collide with, or impersonate, another request's
  // error reference.
  app.use(requestId({ headerName: '' }))
  // The application form needs `same-origin`: with no-referrer Chrome posts its no-JS form with
  // `Origin: null` (decision 0046). Everything else keeps no-referrer.
  const secure = secureHeaders()
  const secureForm = secureHeaders({ referrerPolicy: 'same-origin' })
  // The card payment link's page posts a form too (Finance slice 12).
  app.use((c, next) =>
    c.req.path.startsWith('/apply/') || c.req.path.startsWith('/pay/')
      ? secureForm(c, next)
      : secure(c, next),
  )
  app.use(compress())

  // Request id, masked client IP and device for logs, audit rows and Better Auth hooks.
  app.use('*', async (c, next) => {
    const surface = surfaceOf(c.req.raw.headers)
    const ip = resolveClientIp(
      c.req.raw.headers,
      socketAddress(c),
      env.TRUSTED_IP_HEADER,
      env.TRUSTED_PROXY_HOPS,
    )
    const userAgent = c.req.header('user-agent') ?? null
    c.header('X-Request-Id', c.get('requestId'))
    const scope = {
      requestId: c.get('requestId'),
      ip,
      ipMasked: maskIp(ip),
      userAgent,
      userAgentSummary: userAgentLabel(userAgent),
      auth: {},
    }
    await runWithRequestScope(scope, async () => {
      const started = performance.now()
      await next()
      logger.info('request', {
        requestId: scope.requestId,
        method: c.req.method,
        surface,
        path: loggedPath(c.req.path),
        status: c.res.status,
        ms: Math.round(performance.now() - started),
      })
    })
  })

  // Buyers' public pages live on the customer host only; the admin host never serves them.
  const customerOnly = async (c: Context, next: () => Promise<void>) => {
    if (surfaceOf(c.req.raw.headers) === 'console') return c.notFound()
    await next()
  }
  app.use('/p/*', customerOnly)
  app.use('/apply/*', customerOnly)
  app.use('/pay/*', customerOnly)
  // Paystack posts to the customer host; the admin host never takes its webhooks.
  app.use('/api/webhooks/*', customerOnly)

  // The public price sheet (decision 0044): before Better Auth, so it never reads a session.
  app.route(
    '/',
    priceSheetRoutes({
      db,
      storage,
      rateLimiter: publicRateLimiter,
      features,
      pdfSlots: deps.pdfSlots,
    }),
  )
  // The public application form (decision 0046): the same rules, and the same place.
  app.route(
    '/',
    applicationRoutes({
      db,
      storage,
      rateLimiter: publicRateLimiter,
      features,
      mailer,
      webOrigin: env.WEB_ORIGIN,
      submitSlots: deps.submitSlots,
      bodyDeadlineMs: deps.applyBodyDeadlineMs,
    }),
  )

  // The card payment link (decision 0090): the same rules and place as the price sheet. The
  // organization comes from the link's row; starting a checkout rides `finance.paystack`.
  app.route(
    '/',
    payRoutes({
      db,
      storage,
      rateLimiter: publicRateLimiter,
      features,
      transport: paystack,
      mailer,
      liveKeys: () => paystackDepsOf(paystack).liveKeys,
      webOrigin: env.WEB_ORIGIN,
      checkoutHosts: env.PAYSTACK_CHECKOUT_HOSTS,
      ...(deps.payAfterResponse && { afterResponse: deps.payAfterResponse }),
      ...(deps.payFinishBudgetMs !== undefined && { finishBudgetMs: deps.payFinishBudgetMs }),
      ...(deps.payStartBudgetMs !== undefined && { startBudgetMs: deps.payStartBudgetMs }),
      proofUploads: deps.payProofUploads ?? env.TRANSFER_PROOF_UPLOADS === 'on',
      ...(deps.payProofSpeed && { proofSpeed: deps.payProofSpeed }),
      ...(deps.payProofSlots && { proofSlots: deps.payProofSlots }),
    }),
  )
  // The fake Paystack's checkout page: only with the fake, never in production (env.ts refuses
  // the fake there; this checks again).
  if (isFakeTransport(paystack) && env.NODE_ENV !== 'production') {
    app.use('/api/fake-paystack/*', customerOnly)
    app.route('/', fakeCheckoutRoutes(paystack))
  }

  // Paystack's webhooks (decision 0061, 0087): before Better Auth and the cross-site check
  // (Paystack sends no origin), never feature-gated. Verified by signature, then stored; a new
  // event is settled in this process after the 200 (Finance slice 12), the sweep catching the rest.
  const eventDeps = { db, transport: paystack, mailer, storage }
  const settleAfter = (organizationId: string, eventId: string) => {
    // The live-keys switch is read per event, as every other Paystack path reads it.
    const liveKeys = paystackDepsOf(paystack).liveKeys
    void processEvent({ ...eventDeps, liveKeys }, organizationId, eventId)
  }
  const followUp = deps.webhookFollowUp === undefined ? settleAfter : deps.webhookFollowUp
  app.route(
    '/',
    paystackWebhookRoutes({
      db,
      rateLimiter: publicRateLimiter,
      ...(followUp && { followUp }),
    }),
  )

  // Plain endpoint for uptime checks and load balancers.
  app.get('/health', async (c) => {
    const health = await checkHealth(db)
    return c.json(health, health.status === 'ok' ? 200 : 503)
  })

  // Better Auth: sign-up, sign-in, verify, two-step, reset (decision 0009: same origin).
  app.use(`${AUTH_BASE_PATH}/*`, bodyLimit({ maxSize: 64 * 1024 }))
  app.on(['GET', 'POST'], `${AUTH_BASE_PATH}/*`, async (c) => {
    const surface = surfaceOf(c.req.raw.headers)
    const auth = auths[surface]
    const headers = trustedHeaders(c)
    // Apply our idle and 12-hour rules first, so Better Auth never serves an expired session.
    const cookie = headers.get('cookie')
    if (hasSessionCookie(cookie, surface)) {
      const current = await auth.api.getSession({ headers })
      if (current) await applySessionPolicy(db, current.session)
      // A session of the other surface's kind counts as none here, except to sign it out.
      const kind = current?.user.accountKind === 'staff' ? 'staff' : 'customer'
      if (
        current &&
        cookie &&
        !c.req.path.endsWith('/sign-out') &&
        surfaceRefuses({
          fits: kindFitsSurface(kind, surface),
          enforce: consoleOnAdminHost,
          rule: 'kind',
          where: 'auth_handler',
          surface,
        })
      ) {
        headers.set('cookie', withoutSessionCookie(cookie, surface))
      }
    }
    return auth.handler(new Request(c.req.raw, { headers }))
  })

  // JSON calls are small; file uploads get their own endpoints with their own limits.
  app.use('/rpc/*', bodyLimit({ maxSize: 1024 * 1024 }))

  // Only the surface's own pages may call its procedures from a browser (audit M3): the admin
  // host and the web app are other sites to each other. Better Auth checks its own routes against
  // each instance's trustedOrigins.
  app.use('/rpc/*', async (c, next) => {
    if (
      c.req.method !== 'GET' &&
      c.req.method !== 'HEAD' &&
      isCrossSite(c.req.raw.headers, originFor(surfaceOf(c.req.raw.headers)))
    ) {
      logger.warn('Refused a cross-site call', { requestId: c.get('requestId'), path: c.req.path })
      return c.json({ message: "This request didn't come from Vento Real Estate." }, 403)
    }
    await next()
  })

  app.use('/rpc/*', async (c, next) => {
    const surface = surfaceOf(c.req.raw.headers)
    const { matched, response } = await rpc[surface].handle(c.req.raw, {
      prefix: '/rpc',
      context: {
        db,
        requestId: c.get('requestId'),
        headers: trustedHeaders(c),
        surface,
        auth: auths[surface],
        consoleOnAdminHost,
        mailer,
        paystack,
        storage,
        rateLimiter,
        featureStore: features,
        now: requestClock(c.req.raw.headers, testClock),
      },
    })
    if (matched) return c.newResponse(response.body, response)
    await next()
  })

  return app
}
