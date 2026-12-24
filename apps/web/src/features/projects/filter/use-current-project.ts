import { useQuery } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { uuidParam } from '@vento/ui/lib/search-params'
import { useEffect, useRef } from 'react'
import { useMe } from '@/features/preview/use-effective-permissions'
import { notify } from '@/lib/notify'
import { projectOptionsQuery, projectQuery } from '../projects-queries'
import {
  PROJECT_NOT_AVAILABLE,
  rememberedProject,
  rememberProject,
  resolveProject,
} from './current-project'

/** The project filter's state: the options in view, the chosen one, and how to change it. */
export function useCurrentProject() {
  const me = useMe()
  const requested = useSearch({ from: '/_app/_shell', select: (s) => s.project })
  const entityId = useSearch({ from: '/_app/_shell', select: (s) => uuidParam(s.entity) })
  const navigate = useNavigate()
  const query = useQuery(projectOptionsQuery(entityId))
  const listed = query.data?.items ?? []
  // The options stop at 100: a project past them is looked up on its own before it's dropped.
  const capped = query.data !== undefined && query.data.total > listed.length
  const missing = Boolean(requested) && !listed.some((p) => p.id === requested)
  const lookup = useQuery({
    ...projectQuery(requested ?? ''),
    enabled: query.isSuccess && capped && missing,
    retry: false,
  })
  const found = lookup.data
  const inView =
    found !== undefined &&
    found.archivedAt === null &&
    (entityId === undefined || found.entity.id === entityId)
  // `found` can come from the cache (a page that read the project) even when it's listed: only a
  // missing one is added, never twice.
  const options = inView && missing ? [{ id: found.id, name: found.name }, ...listed] : listed
  const checking = capped && missing && lookup.isPending
  const status = checking ? 'pending' : query.status
  const view =
    status === 'success' ? resolveProject(requested, options) : { project: null, invalid: false }

  function select(projectId: string | null) {
    if (me.organization) rememberProject(me.organization.id, projectId)
    void navigate({ to: '.', search: (prev) => ({ ...prev, project: projectId ?? undefined }) })
  }

  return { ...view, requested, options, status, select }
}

/**
 * Keeps the address and this device's memory in step (as useEntitySync does for companies):
 * drops a project that isn't available with one neutral toast, and on Home restores the last
 * choice when a link has none. Only one filter on the page runs it (the top bar has two copies,
 * one per screen size), so the toast shows once.
 */
export function useProjectSync(restore: boolean, enabled: boolean) {
  const me = useMe()
  const organizationId = me.organization?.id
  const navigate = useNavigate()
  const { requested, options, status, invalid } = useCurrentProject()
  const restored = useRef(false)
  const reported = useRef<string | null>(null)

  useEffect(() => {
    if (!enabled || status !== 'success' || !organizationId) return
    const drop = () =>
      navigate({ to: '.', search: (prev) => ({ ...prev, project: undefined }), replace: true })
    if (requested) {
      if (invalid) {
        if (reported.current !== requested) notify((toast) => toast(PROJECT_NOT_AVAILABLE))
        reported.current = requested
        rememberProject(organizationId, null)
        void drop()
      }
      return
    }
    if (!restore || restored.current) return
    restored.current = true
    const stored = rememberedProject(organizationId)
    if (stored && options.some((p) => p.id === stored)) {
      void navigate({ to: '.', search: (prev) => ({ ...prev, project: stored }), replace: true })
    } else if (stored) {
      rememberProject(organizationId, null)
    }
  }, [enabled, status, invalid, options, organizationId, requested, restore, navigate])
}
