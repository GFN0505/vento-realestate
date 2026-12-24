// The Vento console's own origin (decision 0067). Pure, so env.ts's start-up rule is testable
// without starting a process.

/** `pnpm dev`'s admin app. Outside production an unset ADMIN_ORIGIN means this. */
export const LOCAL_ADMIN_ORIGIN = 'http://localhost:5174'

export type AdminOriginInput = {
  NODE_ENV: 'development' | 'test' | 'production'
  WEB_ORIGIN: string
  ADMIN_ORIGIN?: string | undefined
}

/**
 * The admin origin to use, or why it can't be used. Production must name it, over https, on a
 * different host from the web app's: one shared host would make the two surfaces one.
 */
export function resolveAdminOrigin(
  input: AdminOriginInput,
): { origin: string; problem?: never } | { origin?: never; problem: string } {
  const production = input.NODE_ENV === 'production'
  if (!input.ADMIN_ORIGIN && production) return { problem: 'ADMIN_ORIGIN: Required in production' }
  const admin = new URL(input.ADMIN_ORIGIN ?? LOCAL_ADMIN_ORIGIN)
  const web = new URL(input.WEB_ORIGIN)
  if (production && admin.protocol !== 'https:') return { problem: 'ADMIN_ORIGIN: Use https://' }
  // Hosts include the port, so localhost:5173 and localhost:5174 are two hosts in development.
  // In production the names themselves must differ (cookies ignore ports).
  if (admin.host === web.host || (production && admin.hostname === web.hostname)) {
    return { problem: "ADMIN_ORIGIN: Use a different host from WEB_ORIGIN's" }
  }
  return { origin: admin.origin }
}
