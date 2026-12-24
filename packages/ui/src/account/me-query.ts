import { ORPCError } from '@orpc/client'
import type { QueryClient } from '@tanstack/react-query'
import type { PersonalQueryUtils } from './client-context'

/**
 * Who is signed in and where they go next. Guards and pages share this one query. Coming back
 * to the tab always rechecks it, so a changed role, a removal or an organization switched in
 * another tab shows up without waiting for a request. Takes the app's client, because route
 * guards run outside React; inside React use `useVentoClient().orpc`.
 */
export function meQuery(orpc: PersonalQueryUtils) {
  return orpc.account.me.queryOptions({
    staleTime: 30_000,
    refetchOnWindowFocus: 'always',
    retry: false,
  })
}

export function isUnauthorized(error: unknown): boolean {
  return error instanceof ORPCError && error.code === 'UNAUTHORIZED'
}

/** After a sign-in or sign-out, drop everything cached for the previous person. */
export function resetForNewSession(queryClient: QueryClient) {
  queryClient.removeQueries()
}
