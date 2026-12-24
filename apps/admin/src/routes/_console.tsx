import { createFileRoute } from '@tanstack/react-router'
import { ConsoleBoot } from '@/features/shell/console-boot'
import { ConsoleNotFound, ConsoleRouteError } from '@/features/shell/console-frame-errors'
import { ConsoleLayout } from '@/features/shell/console-layout'
import { requireStaff } from '@/lib/staff-session'

/*
 * The Vento Real Estate console (decisions 0021, 0067): every signed-in page of the admin host.
 * Only `beforeLoad` stays in the main chunk; the shell and pages are split off. Signed out goes
 * to sign-in and comes back; two-step not set up goes to its setup first.
 */
export const Route = createFileRoute('/_console')({
  beforeLoad: async ({ context, location }) => ({
    me: await requireStaff(context.queryClient, location),
  }),
  // The session check on arrival draws a skeleton at once, never a blank frame; a cached check
  // resolves before any timer, so moving between pages never shows it.
  pendingComponent: ConsoleBoot,
  pendingMs: 0,
  pendingMinMs: 0,
  component: ConsoleLayout,
  errorComponent: ConsoleRouteError,
  notFoundComponent: ConsoleNotFound,
})
