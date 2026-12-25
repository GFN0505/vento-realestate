import { createFileRoute, Outlet, redirect } from '@tanstack/react-router'
import { safeRedirect } from '@vento/ui/lib/safe-redirect'
import { isStaff, staffMeQuery } from '@/lib/staff-session'

/** Opened while signed in too: the staff sign-up checks the email it was sent to. */
const OPEN_WHEN_SIGNED_IN = ['/staff-invitation']

export const Route = createFileRoute('/_auth')({
  // Staff already signed in and set up go straight to the console, to the page they asked for
  // if a guard sent them here. Anyone else (or a failed check, e.g. the API is down) sees the
  // page; the console's own guard handles the rest. `?elsewhere=` means a guard just signed
  // someone out: show the page and never send again (no loop).
  beforeLoad: async ({ context, location }) => {
    if (OPEN_WHEN_SIGNED_IN.some((path) => location.pathname.startsWith(path))) return
    const search = location.search as { redirect?: unknown; elsewhere?: unknown }
    if (search.elsewhere) return
    const me = await context.queryClient.fetchQuery(staffMeQuery()).catch(() => null)
    if (me && isStaff(me) && me.nextStep === 'console') {
      throw redirect({ href: safeRedirect(search.redirect), replace: true })
    }
  },
  component: Outlet,
})
