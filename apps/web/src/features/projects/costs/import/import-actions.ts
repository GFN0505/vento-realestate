import type { QueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { toastApiError } from '@/lib/api-errors'
import { client, orpc } from '@/lib/orpc'
import { invalidateCosts } from '../costs-queries'
import { itemsText } from './import-words'

/** After an import, an Undo or a discard: the BoQ, budgets, % and the import history. */
export function refreshAfterImport(queryClient: QueryClient, projectId: string): void {
  invalidateCosts(queryClient, projectId)
  void queryClient.invalidateQueries({ queryKey: orpc.projects.boqImport.list.key() })
}

/** Undo a whole import (question 12): exactly the items it added, edited or not. */
export async function undoImport(
  queryClient: QueryClient,
  projectId: string,
  jobId: string,
  /** The items it had before Undo: the toast says how many went (T3). */
  items: number,
): Promise<boolean> {
  try {
    await client.projects.boqImport.undo({ jobId })
    toast.success(`Import undone · ${itemsText(items)} left the BoQ`)
    return true
  } catch (error) {
    toastApiError(error)
    return false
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
