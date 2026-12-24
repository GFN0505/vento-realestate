import { AUTH_ERROR_CODES } from '@vento/shared'
import type { DbOrTx } from '@/db/client'
import { type AccountKind, originFor, type Surface } from '@/lib/surface'
import { recordAccountEvent } from '@/modules/audit/audit.service'

/**
 * The answer for an account that signed in at the other surface's door (decision 0067): which
 * address to use instead. The host comes from configuration, so the web app needs none of its own.
 */
export function wrongSurfaceBody(kind: AccountKind): {
  code: string
  message: string
  signInAt: string
} {
  if (kind === 'staff') {
    const signInAt = originFor('console')
    return {
      code: AUTH_ERROR_CODES.STAFF_ACCOUNT_ELSEWHERE,
      message: `This is a Vento Real Estate staff account. Sign in at ${new URL(signInAt).host}.`,
      signInAt,
    }
  }
  const signInAt = originFor('app')
  return {
    code: AUTH_ERROR_CODES.CUSTOMER_ACCOUNT_ELSEWHERE,
    message: `This sign-in is for Vento Real Estate staff. Sign in to your workspace at ${new URL(signInAt).host}.`,
    signInAt,
  }
}

/** The refused attempt in the person's own trail, like a wrong password (no session was kept). */
export async function recordWrongSurface(
  db: DbOrTx,
  user: { id: string },
  input: { surface: Surface; method: 'password' | 'totp' | 'backup_code' | 'passkey' },
): Promise<void> {
  await recordAccountEvent(db, {
    userId: user.id,
    action: 'auth.wrong_surface',
    actor: { userId: null, name: 'Sign-in attempt' },
    metadata: { surface: input.surface, method: input.method },
  })
}
