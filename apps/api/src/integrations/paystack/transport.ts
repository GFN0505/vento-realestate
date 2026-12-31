import { createFakeTransport } from './fake'
import type { PaystackTransport } from './gateway'
import { createHttpTransport } from './http'

// Which Paystack the app talks to (plan §5; decision 0087): `http` (api.paystack.co) in
// production and on staging, `fake` (in-process, deterministic) everywhere else by default.
// env.ts refuses `fake` in production. The app's deps carry the result, as they carry the
// mailer; tests inject `scriptedGateway()` and never reach either.

export type PaystackEnv = {
  PAYSTACK_TRANSPORT: 'http' | 'fake'
  /** Where the fake's checkout page is served (the web origin, which routes /api to the API). */
  WEB_ORIGIN?: string
}

export function createPaystack(env: PaystackEnv): PaystackTransport {
  return env.PAYSTACK_TRANSPORT === 'http'
    ? createHttpTransport()
    : createFakeTransport({ origin: env.WEB_ORIGIN })
}
