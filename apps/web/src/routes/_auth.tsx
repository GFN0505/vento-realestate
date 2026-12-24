import { createFileRoute, Outlet, redirect } from '@tanstack/react-router'
import { meQuery } from '@/features/account/api'
import { sendStaffElsewhere } from '@/features/account/staff-elsewhere'

/** Opened while signed in too: an invitation checks the email it was sent to. */
const OPEN_WHEN_SIGNED_IN = ['/accept-invitation']

export const Route = createFileRoute('/_auth')({
  // Someone already signed in and set up doesn't need the sign-in screens: they go to their
  // workspace. A Vento Real Estate staff session is signed out and pointed at the staff sign-in
  // (decision 0067; unreachable today, see staff-elsewhere.ts). Anyone else (or a failed check,
  // e.g. the API is down) sees the page.
  beforeLoad: async ({ context, location }) => {
    if (OPEN_WHEN_SIGNED_IN.some((path) => location.pathname.startsWith(path))) return
    // Already sent here by sendStaffElsewhere: show the page, never send again (no loop).
    if ('elsewhere' in location.search) return
    const me = await context.queryClient.fetchQuery(meQuery()).catch(() => null)
    if (me?.nextStep === 'ready') throw redirect({ to: '/' })
    if (me?.nextStep === 'console') return sendStaffElsewhere(context.queryClient)
  },
  component: Outlet,
})
