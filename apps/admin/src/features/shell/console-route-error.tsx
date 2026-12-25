import { type ErrorComponentProps, useRouter } from '@tanstack/react-router'
import { OfflinePage } from '@vento/ui/components/errors/offline-page'
import {
  chunkFailureAction,
  lastChunkReloadAt,
  reloadForNewVersion,
} from '@vento/ui/lib/chunk-errors'
import { connection } from '@vento/ui/lib/connection'
import {
  errorReference,
  isChunkLoadFailure,
  isNetworkFailure,
  isNotFound,
} from '@vento/ui/lib/error-data'
import { useCallback, useEffect } from 'react'
import { ConsoleNotFoundPage } from './console-not-found'
import { LazyServerErrorPage } from './lazy-server-error-page'

/**
 * A console page's error boundary: 404, offline or 500 in the page area, never the customer
 * pages (no "Go to home", no ⌘K). "Try again" reloads the route's data. No shell here: this is
 * also the router's default and the root's, in the entry (the frame versions are in
 * console-frame-errors.tsx, split off with the layout).
 */
export function ConsolePageError({ error, reset }: ErrorComponentProps) {
  const router = useRouter()
  const online = connection.isOnline()
  const stale = isChunkLoadFailure(error) && online
  const action = stale
    ? chunkFailureAction({ online: true, lastReloadAt: lastChunkReloadAt(), now: Date.now() })
    : null
  const retry = useCallback(() => {
    reset()
    void router.invalidate()
  }, [reset, router])

  useEffect(() => {
    if (action === 'reload') reloadForNewVersion()
  }, [action])

  if (isNotFound(error)) return <ConsoleNotFoundPage />
  if (!online || isNetworkFailure(error) || (isChunkLoadFailure(error) && !online)) {
    return <OfflinePage onRetry={retry} />
  }
  if (action === 'reload') return null
  return <LazyServerErrorPage reference={errorReference(error)} onRetry={retry} />
}
