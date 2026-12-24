import { env } from '@/env'

// Which front door a request came through (decision 0067): the customer app or the Vento
// console. One API answers both hosts; the surface picks the Better Auth instance, the router,
// the CSRF origin and the cookie names.

export type Surface = 'app' | 'console'
export type AccountKind = 'customer' | 'staff'

/** Better Auth's cookie prefix per surface: different names, so cookies on localhost (which ignore
 * ports) or tossed from a sibling host are never read as the other surface's session. */
export const COOKIE_PREFIX: Record<Surface, string> = { app: 'vento', console: 'vento_console' }

const sessionCookiePatterns: Record<Surface, RegExp> = {
  app: /(?:^|;\s*)(?:__Secure-)?vento\.session_token=/,
  console: /(?:^|;\s*)(?:__Secure-)?vento_console\.session_token=/,
}

/** True when the Cookie header carries this surface's session cookie. */
export function hasSessionCookie(cookie: string | null, surface: Surface): boolean {
  return sessionCookiePatterns[surface].test(cookie ?? '')
}

/** The Cookie header without this surface's session cookie (both secure and plain names). */
export function withoutSessionCookie(cookie: string, surface: Surface): string {
  const name = `${COOKIE_PREFIX[surface]}.session_token`
  return cookie
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part && !part.startsWith(`${name}=`) && !part.startsWith(`__Secure-${name}=`))
    .join('; ')
}

/**
 * The request's surface from its Host header, compared exactly (case aside) with ADMIN_ORIGIN's
 * host. Anything else, including a missing or unknown host, is `app`: it has no console, so a
 * proxy that drops Host shuts staff out but opens nothing (plan risk 1).
 */
export function surfaceOf(headers: Headers, adminOrigin: string = env.ADMIN_ORIGIN): Surface {
  const host = headers.get('host')?.trim().toLowerCase()
  return host && host === new URL(adminOrigin).host ? 'console' : 'app'
}

/** The surface's own origin: its Better Auth baseURL, trusted origin, CSRF origin and passkey RP. */
export function originFor(surface: Surface): string {
  return new URL(surface === 'console' ? env.ADMIN_ORIGIN : env.WEB_ORIGIN).origin
}

/** Staff work only in the console, customers only in the app. */
export function kindFitsSurface(kind: AccountKind, surface: Surface): boolean {
  return (kind === 'staff') === (surface === 'console')
}
