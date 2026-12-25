import { useQueryClient } from '@tanstack/react-query'
import type { ErrorComponentProps } from '@tanstack/react-router'
import { staffMeQuery } from '@/lib/staff-session'
import { ConsoleNotFoundPage } from './console-not-found'
import { ConsolePageError } from './console-route-error'
import { ConsoleShell } from './console-shell'

/**
 * The layout itself failed: the same pages inside the shell frame. Before anyone is known (the
 * first `me` failed, e.g. offline on arrival) the shell can't draw, so the page stands alone.
 */
export function ConsoleRouteError(props: ErrorComponentProps) {
  const known = useQueryClient().getQueryData(staffMeQuery().queryKey) !== undefined
  if (!known) return <ConsolePageError {...props} />
  return (
    <ConsoleShell>
      <ConsolePageError {...props} />
    </ConsoleShell>
  )
}

/** A notFound thrown below the console replaces the layout, so it brings the shell with it. */
export function ConsoleNotFound() {
  return (
    <ConsoleShell>
      <ConsoleNotFoundPage />
    </ConsoleShell>
  )
}
