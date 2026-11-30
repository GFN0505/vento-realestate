import { createFileRoute, Outlet } from '@tanstack/react-router'
import { moduleGuard } from '@/features/shell/module-route'

// Projects' layout: the list (`/projects`) and a project (`/projects/$projectId`) under one guard.
export const Route = createFileRoute('/_app/_shell/projects')({
  staticData: { module: 'projects' },
  // Before any loader: a module the organization lacks is a 404, a role without view a 403.
  beforeLoad: moduleGuard('projects'),
  component: Outlet,
})
