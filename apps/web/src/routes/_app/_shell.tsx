import { createFileRoute, Outlet, retainSearchParams } from '@tanstack/react-router'
import { LazyNotFoundPage } from '@/components/errors/lazy-pages'
import { AppShell } from '@/components/shell/app-shell'
import { entitiesQuery } from '@/features/entity/use-current-entity'

type ShellSearch = { entity?: string; project?: string }

const short = (v: unknown) => (typeof v === 'string' && v && v.length <= 64 ? v : undefined)

export const Route = createFileRoute('/_app/_shell')({
  // Hand-written (no zod in the entry). Any short string is kept so an unavailable id can be
  // reported once and dropped; the entity and project hooks do that (decisions 0014, 0030).
  validateSearch: (search: Record<string, unknown>): ShellSearch => ({
    entity: short(search.entity),
    project: short(search.project),
  }),
  // The company and the project stay selected across pages, back and forward.
  search: { middlewares: [retainSearchParams(['entity', 'project'])] },
  loader: ({ context }) => {
    // Not awaited: the switcher shows a skeleton; pages never wait for it.
    void context.queryClient.prefetchQuery(entitiesQuery())
  },
  component: () => (
    <AppShell>
      <Outlet />
    </AppShell>
  ),
  // A thrown notFound replaces this route's component, so the 404 brings the shell with it.
  notFoundComponent: () => (
    <AppShell>
      <LazyNotFoundPage />
    </AppShell>
  ),
})
