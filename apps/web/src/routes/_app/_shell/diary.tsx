import { createFileRoute, Outlet } from '@tanstack/react-router'
import { moduleGuard } from '@/features/shell/module-route'

const guard = moduleGuard('diary')

// The site diary (Projects slice 2): the Site diary page and the entry form. Projects' module,
// behind `projects.site_diary` (a 404 without it).
export const Route = createFileRoute('/_app/_shell/diary')({
  staticData: { module: 'projects' },
  beforeLoad: ({ context }) => guard({ context }),
  component: Outlet,
})
