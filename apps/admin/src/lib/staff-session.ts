import type { QueryClient } from '@tanstack/react-query'
import { type ParsedLocation, redirect } from '@tanstack/react-router'
import type { Me } from '@vento/shared'
import { isUnauthorized, meQuery } from '@vento/ui/account/me-query'
import { vento } from './console-client'

/** Who is signed in here, or null (signed out, or the check failed). */
export const staffMeQuery = () => meQuery(vento.orpc)

/**
 * A staff account: an active super-admin, or one who still has to set two-step up (joining, or
 * after a reset). The API answers a customer session on this host as signed out (decision 0067),
 * so a customer never reaches the checks below; they stay as defence in depth.
 */
export function isStaff(me: Me): boolean {
  return me.console !== null || me.twoStepRequiredBy?.reason === 'super_admin'
}

/**
 * A customer session here: sign it out and say where it belongs. Throws the redirect. Unreachable
 * today (see isStaff); `_auth` lets `?elsewhere=` through, so a failed sign-out can't loop.
 */
export async function sendCustomerElsewhere(queryClient: QueryClient): Promise<never> {
  const { signOut } = await import('./sign-out')
  await signOut(queryClient).catch(() => {})
  throw redirect({ to: '/sign-in', search: { elsewhere: 'customer' }, replace: true })
}

/**
 * The signed-in pages' guard (plan §6): signed out → sign-in (back here after); two-step not
 * set up → its setup; not staff → signed out, with the customer address named.
 */
export async function requireStaff(
  queryClient: QueryClient,
  location: ParsedLocation,
  { setup = false } = {},
): Promise<Me> {
  const me = await queryClient
    .ensureQueryData({ ...staffMeQuery(), revalidateIfStale: true })
    .catch((error: unknown) => {
      if (isUnauthorized(error)) {
        throw redirect({ to: '/sign-in', search: { redirect: location.href } })
      }
      throw error
    })
  if (!isStaff(me)) return sendCustomerElsewhere(queryClient)
  const needsSetup = me.nextStep === 'two_step_setup'
  if (needsSetup && !setup) throw redirect({ to: '/two-step/setup' })
  if (!needsSetup && setup) throw redirect({ to: '/' })
  return me
}
