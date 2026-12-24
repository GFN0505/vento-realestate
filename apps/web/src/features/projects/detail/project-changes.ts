import type { QueryClient } from '@tanstack/react-query'
import { PROJECT_STATUS_LABELS, type ProjectStatus } from '@vento/shared'
import { OFFLINE_SAVE_ERROR, toastApiError } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { PROJECTS_COPY } from '../project-words'
import { invalidateProject, refreshProject } from '../projects-queries'

const UNDO_MS = 8000

function online(): boolean {
  if (connection.isOnline()) return true
  toast.error(OFFLINE_SAVE_ERROR)
  return false
}

export async function restoreProject(queryClient: QueryClient, id: string): Promise<boolean> {
  if (!online()) return false
  try {
    await client.projects.restore({ id })
    invalidateProject(queryClient, id)
    toast.success(PROJECTS_COPY.restored)
    return true
  } catch (error) {
    toastApiError(error)
    return false
  }
}

/** Archive: reversible, so it runs at once with "Project archived · Undo" (undo over confirm). */
export async function archiveProject(queryClient: QueryClient, id: string): Promise<boolean> {
  if (!online()) return false
  try {
    await client.projects.archive({ id })
    invalidateProject(queryClient, id)
    toast.success(PROJECTS_COPY.archived, {
      duration: UNDO_MS,
      action: { label: 'Undo', onClick: () => void restoreProject(queryClient, id) },
    })
    return true
  } catch (error) {
    toastApiError(error)
    return false
  }
}

/** A status move from the header ("Start construction", "Back to planning"…). */
export async function moveStatus(
  queryClient: QueryClient,
  project: { id: string; version: number },
  status: ProjectStatus,
): Promise<boolean> {
  if (!online()) return false
  try {
    const saved = await client.projects.setStatus({
      id: project.id,
      expectedVersion: project.version,
      status,
    })
    refreshProject(queryClient, saved)
    toast.success(`Status changed to ${PROJECT_STATUS_LABELS[status]}`)
    return true
  } catch (error) {
    toastApiError(error)
    invalidateProject(queryClient, project.id)
    return false
  }
}

/** Unlink a parcel, with Undo that links it again. */
export async function unlinkParcel(
  queryClient: QueryClient,
  projectId: string,
  parcelId: string,
): Promise<void> {
  if (!online()) return
  try {
    const saved = await client.projects.parcels.unlink({ projectId, parcelId })
    refreshProject(queryClient, saved)
    toast.success('Parcel unlinked', {
      duration: UNDO_MS,
      action: {
        label: 'Undo',
        onClick: () =>
          void client.projects.parcels
            .link({ projectId, parcelId })
            .then((p) => refreshProject(queryClient, p), toastApiError),
      },
    })
  } catch (error) {
    toastApiError(error)
  }
}
