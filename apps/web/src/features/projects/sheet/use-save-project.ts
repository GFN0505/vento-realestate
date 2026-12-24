import { useQueryClient } from '@tanstack/react-query'
import type { CreateProjectInput, ProjectDetail, UpdateProjectInput } from '@vento/shared'
import { errorReason, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { createdToast, savedToast } from '../project-words'
import { projectQuery, refreshProject } from '../projects-queries'
import type { ProjectForm, ProjectFormValues } from './project-values'

/** Refusals that belong on a field rather than above the buttons. */
const FIELD_REASONS: Record<string, keyof ProjectFormValues> = {
  name_taken: 'name',
  lga_not_in_state: 'lga',
  dates_incomplete: 'plannedHandoverOn',
  phases_outside_dates: 'plannedStartOn',
  manager_unavailable: 'managerMemberId',
  // Sales slice 1: a block that units use ("Block A has 20 units. Move them to another block first.").
  area_has_units: 'areas',
}

/**
 * Create or save a project. What was typed stays on any refusal: a field's problem goes on the
 * field, anything else above the buttons. When someone saved it first (CONFLICT `stale`), the
 * latest project is fetched so the next Save is checked against it.
 */
export function useSaveProject(
  form: ProjectForm,
  project: Pick<ProjectDetail, 'id' | 'version'> | null,
  onSaved: (project: ProjectDetail) => void,
) {
  const queryClient = useQueryClient()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [expectedVersion, setExpectedVersion] = useState(project?.version)

  async function catchUp(id: string) {
    const latest = await queryClient
      .fetchQuery({ ...projectQuery(id), staleTime: 0 })
      .catch(() => null)
    if (!latest) return
    refreshProject(queryClient, latest)
    setExpectedVersion(latest.version)
  }

  async function run(call: () => Promise<ProjectDetail>, text: (p: ProjectDetail) => string) {
    setError(null)
    if (!connection.isOnline()) {
      setError(new Error(OFFLINE_SAVE_ERROR))
      return false
    }
    setPending(true)
    try {
      const saved = await call()
      refreshProject(queryClient, saved)
      toast.success(text(saved))
      onSaved(saved)
      return true
    } catch (caught) {
      const reason = errorReason(caught)
      const field = reason ? FIELD_REASONS[reason] : undefined
      if (field && caught instanceof Error) {
        form.setError(field, { message: caught.message }, { shouldFocus: true })
      } else {
        setError(caught)
      }
      if (project && reason === 'stale') await catchUp(project.id)
      return false
    } finally {
      setPending(false)
    }
  }

  return {
    pending,
    error,
    create: (input: CreateProjectInput) =>
      run(
        () => client.projects.create(input),
        (p) => createdToast(p.name),
      ),
    save: (input: UpdateProjectInput) =>
      run(
        () =>
          client.projects.update({
            ...input,
            expectedVersion: expectedVersion ?? input.expectedVersion,
          }),
        (p) => savedToast(p.name),
      ),
  }
}
