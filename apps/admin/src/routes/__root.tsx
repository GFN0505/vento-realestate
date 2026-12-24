import { createRootRouteWithContext, Outlet } from '@tanstack/react-router'
import { useSessionExpired } from '@vento/ui/account/session-expired'
import { lazy, Suspense, useEffect, useState } from 'react'
import { consoleGate } from '@/features/gate/console-gate'
import { ConsolePageError } from '@/features/shell/console-route-error'
import { StandaloneNotFound } from '@/features/shell/standalone-not-found'
import type { RouterContext } from '@/router'

// Rarely needed, so its dialog and code input only load when a session actually ends.
const SessionExpiredDialog = lazy(() =>
  import('@vento/ui/account/session-expired-dialog').then((m) => ({
    default: m.SessionExpiredDialog,
  })),
)

// Mounted once the page is idle. Sonner replays toasts raised before it subscribes.
const Toaster = lazy(() => import('@vento/ui/ui/sonner').then((m) => ({ default: m.Toaster })))

function useIdle(): boolean {
  const [idle, setIdle] = useState(false)
  useEffect(() => {
    const request = window.requestIdleCallback ?? ((fn: () => void) => window.setTimeout(fn, 200))
    request(() => setIdle(true), { timeout: 1500 })
  }, [])
  return idle
}

/** The page passes to someone else: their console window isn't this tab's to keep. */
const forgetConsoleWindow = () => consoleGate.reset()

export const Route = createRootRouteWithContext<RouterContext>()({
  component: RootLayout,
  errorComponent: ConsolePageError,
  notFoundComponent: StandaloneNotFound,
})

function RootLayout() {
  const sessionEnded = useSessionExpired()
  const idle = useIdle()
  return (
    <>
      <Outlet />
      {sessionEnded && (
        <Suspense>
          <SessionExpiredDialog onSomeoneElse={forgetConsoleWindow} resetBy="another super-admin" />
        </Suspense>
      )}
      {idle && (
        <Suspense>
          <Toaster position="top-center" />
        </Suspense>
      )}
    </>
  )
}
