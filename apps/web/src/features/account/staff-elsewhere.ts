import type { QueryClient } from '@tanstack/react-query'
import { redirect } from '@tanstack/react-router'

/**
 * Defence in depth, unreachable today: the API answers a staff session on the customer host as
 * signed out (decision 0067), so `account.me` never says `console` here. Should that ever change,
 * sign the session out and show the sign-in naming the staff sign-in. `_auth` lets
 * `?elsewhere=` through untouched, so a failed sign-out can't loop. Throws the redirect; the
 * sign-out loads lazily, so the guards keep the Better Auth client out of the entry.
 */
export async function sendStaffElsewhere(queryClient: QueryClient): Promise<never> {
  const { signOut } = await import('./sign-out')
  await signOut(queryClient).catch(() => {})
  throw redirect({ to: '/sign-in', search: { elsewhere: 'staff' }, replace: true })
}
