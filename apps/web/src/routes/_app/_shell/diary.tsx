import { createFileRoute, Outlet, redirect } from '@tanstack/react-router'
import { effectiveAccessFrom } from '@/features/preview/use-effective-permissions'
import { moduleGuard } from '@/features/shell/module-route'
import { can } from '@/lib/permissions'

const guard = moduleGuard('diary')

// The site diary (Projects slice 2): the entry form now; the cross-project feed comes next.
// Projects' module, behind `projects.site_diary` (a 404 without it). Until the Site diary page
// lands (slice 2 PR 4), /diary itself sends those who add entries to the form and the rest to
// Projects, where each project's diary will be. No index route: one less route on Home's load.
export const Route = createFileRoute('/_app/_shell/diary')({
  staticData: { module: 'projects' },
  beforeLoad: ({ context, location }) => {
    guard({ context })
    if (location.pathname.replace(/\/$/, '') !== '/diary') return
    const access = effectiveAccessFrom(context.queryClient)
    if (can(access?.permissions ?? null, 'projects', 'create')) throw redirect({ to: '/diary/new' })
    throw redirect({ to: '/projects' })
  },
  component: Outlet,
})
