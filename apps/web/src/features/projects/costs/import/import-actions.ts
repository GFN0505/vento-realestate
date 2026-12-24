import type { QueryClient } from '@tanstack/react-query'
import { toastApiError } from '@vento/ui/lib/api-errors'
import { toast } from 'sonner'
import { client, orpc } from '@/lib/orpc'
import { invalidateCosts } from '../costs-queries'
import { itemsText } from './import-words'

/** After an import, an Undo or a discard: the BoQ, budgets, % and the import history. */
export function refreshAfterImport(queryClient: QueryClient, projectId: string): void {
  invalidateCosts(queryClient, projectId)
  void queryClient.invalidateQueries({ queryKey: orpc.projects.boqImport.list.key() })
}

/**
 * Undo a whole import (question 12): exactly the items it added, edited or not. On a project
 * whose original budget is kept it may wait for approval instead (decision 0038), with `reason`
 * as the approver's Why?. Refusals come back for the caller to show where they belong.
 */
export async function undoImport(
  queryClient: QueryClient,
  projectId: string,
  jobId: string,
  /** The items it had before Undo: the toast says how many went (T3). */
  items: number,
  reason?: string,
): Promise<{ ok: true } | { ok: false; error: unknown }> {
  try {
    const { waiting } = await client.projects.boqImport.undo({ jobId, ...(reason && { reason }) })
    toast.success(waiting?.notice ?? `Import undone · ${itemsText(items)} left the BoQ`)
    return { ok: true }
  } catch (error) {
    return { ok: false, error }
  } finally {
    refreshAfterImport(queryClient, projectId)
  }
}

/** Cancel a waiting import: its staged rows go. Idempotent. */
export async function discardImport(queryClient: QueryClient, projectId: string, jobId: string) {
  try {
    await client.projects.boqImport.discard({ jobId })
  } catch (error) {
    toastApiError(error)
  } finally {
    refreshAfterImport(queryClient, projectId)
  }
}
