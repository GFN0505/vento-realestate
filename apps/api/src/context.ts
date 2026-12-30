import type { Auth } from '@/auth/auth'
import type { DbOrTx } from '@/db/client'
import type { Mailer } from '@/email/mailer'
import type { PaystackTransport } from '@/integrations/paystack/gateway'
import type { RateLimiter } from '@/lib/rate-limit'
import type { Surface } from '@/lib/surface'
import type { FeatureStore } from '@/platform/feature-store'
import type { Storage } from '@/storage'

/** What every procedure receives. */
export type BaseContext = {
  /** The pool, or a transaction in tests. */
  db: DbOrTx
  requestId: string
  /** Request headers (cookies), for Better Auth session lookups. */
  headers: Headers
  /** Response headers (Set-Cookie), filled by oRPC's ResponseHeadersPlugin. */
  resHeaders?: Headers
  /** The front door this request came through, from its Host (decision 0067). */
  surface: Surface
  /** The surface's own Better Auth instance (its cookies, origin and passkey relying party). */
  auth: Auth
  /** `CONSOLE_ON_ADMIN_HOST`, or a test's override: whether the surface rules refuse. */
  consoleOnAdminHost: boolean
  mailer: Mailer
  /**
   * Which Paystack procedures talk to (decision 0087): `http` or the fake, from
   * PAYSTACK_TRANSPORT; tests pass a scripted one. Bound to a key per call, never holding one.
   */
  paystack: PaystackTransport
  /** Private file storage (decision 0025); the memory driver in tests. */
  storage: Storage
  rateLimiter: RateLimiter
  /** The in-memory availability snapshot (decision 0016). */
  featureStore: FeatureStore
  /**
   * The request's clock for time-bound rules (reminders' quiet hours): the real one, or in e2e
   * the `x-vento-test-now` header's (lib/test-clock.ts).
   */
  now: () => Date
}
