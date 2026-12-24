import { useQueryClient } from '@tanstack/react-query'
import { type ErrorComponentProps, useMatches, useRouter } from '@tanstack/react-router'
import { useInShell } from '@vento/ui/components/errors/error-state'
import { OfflinePage } from '@vento/ui/components/errors/offline-page'
import {
  chunkFailureAction,
  lastChunkReloadAt,
  reloadForNewVersion,
} from '@vento/ui/lib/chunk-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReference } from '@vento/ui/lib/error-data'
import { useCallback, useEffect } from 'react'
import { meQuery } from '@/features/account/api'
import { ModuleForbiddenError } from '@/features/shell/module-forbidden-error'
import { routeModule } from '@/features/shell/route-module'
import { OfflineSignInNeeded } from '@/lib/site-diary-device'
import { LazyForbiddenPage, LazyNotFoundPage, LazyServerErrorPage } from './lazy-pages'
import { routeErrorKind } from './route-error-kind'

/**
 * Every route's error boundary (plan 6.1). Inside the shell the page area shows the designed
 * page and the shell stays; outside it (the shell itself failed) the page stands alone.
 * "Try again" resets the boundary and reloads the route's data, never the whole page.
 */
export function ShellRouteError({ error, reset }: ErrorComponentProps) {
  const router = useRouter()
  const queryClient = useQueryClient()
  const inShell = useInShell()
  const module = useMatches({ select: routeModule })
  const kind = routeErrorKind(error, { inShell, online: connection.isOnline() })
  // A new deploy: one guarded full reload; if that already happened, say something went wrong.
  const staleAction =
    kind === 'stale_code'
      ? chunkFailureAction({ online: true, lastReloadAt: lastChunkReloadAt(), now: Date.now() })
      : null
  const retry = useCallback(() => {
    reset()
    void router.invalidate()
  }, [reset, router])

  useEffect(() => {
    if (kind === 'two_step' && inShell) {
      // Fresh `me` says two-step is required: the setup opens over the page (3d), and finishing
      // it reloads this route's data.
      void queryClient.refetchQueries({ queryKey: meQuery().queryKey })
    } else if (kind === 'two_step') {
      // Fresh `me` first, so the guard sees the new step and sends them to two-step setup.
      void queryClient
        .refetchQueries({ queryKey: meQuery().queryKey })
        .then(() => router.invalidate())
    }
    if (staleAction === 'reload') reloadForNewVersion()
    if (kind === 'toast') {
      void import('@vento/ui/lib/api-errors').then((m) => m.toastApiError(error))
    }
  }, [kind, inShell, staleAction, error, queryClient, router])

  switch (kind) {
    case 'forbidden':
      // The guard's own module first: a page may need two (Payment plans: Settings, then Sales).
      return (
        <LazyForbiddenPage module={error instanceof ModuleForbiddenError ? error.module : module} />
      )
    case 'not_found':
      return <LazyNotFoundPage />
    case 'offline':
      return <OfflinePage onRetry={retry} signInNeeded={error instanceof OfflineSignInNeeded} />
    case 'stale_code':
      return staleAction === 'reload' ? null : (
        <LazyServerErrorPage reference={null} onRetry={retry} />
      )
    case 'server':
      return <LazyServerErrorPage reference={errorReference(error)} onRetry={retry} />
    default:
      // two_step redirects; toast explains. The shell around stays usable.
      return null
  }
}
