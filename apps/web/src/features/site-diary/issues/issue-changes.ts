import type { QueryClient } from '@tanstack/react-query'
import type { IssueRow } from '@vento/shared'
import { OFFLINE_SAVE_ERROR, toastApiErrorAt } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { toast } from 'sonner'
import { client, orpc } from '@/lib/orpc'
import { DIARY_TOAST } from '../diary-toast'
import { invalidateSite } from '../feed/diary-queries'
import { ISSUE_COPY } from './issue-words'

/*
 * Resolve and reopen (projects.edit). Both are idempotent on the server, so Undo is simply the
 * other one. Online only, like every write but a new diary entry.
 */

const UNDO_MS = 8000

/** The issue's entry shows the issue too: refresh it with the lists. */
function refresh(queryClient: QueryClient, issue: IssueRow): void {
  invalidateSite(queryClient)
  void queryClient.invalidateQueries({
    queryKey: orpc.projects.diary.get.key({ input: { id: issue.entryId } }),
  })
}

async function move(
  queryClient: QueryClient,
  write: () => Promise<IssueRow>,
): Promise<IssueRow | null> {
  if (!connection.isOnline()) {
    toast.error(OFFLINE_SAVE_ERROR, DIARY_TOAST)
    return null
  }
  try {
    const issue = await write()
    refresh(queryClient, issue)
    return issue
  } catch (error) {
    toastApiErrorAt(error, DIARY_TOAST)
    invalidateSite(queryClient)
    return null
  }
}

export async function reopenIssue(queryClient: QueryClient, id: string): Promise<boolean> {
  const issue = await move(queryClient, () => client.projects.issues.reopen({ id }))
  if (issue) toast.success(ISSUE_COPY.reopened, DIARY_TOAST)
  return issue !== null
}

/** "Issue resolved · Undo". */
export async function resolveIssue(queryClient: QueryClient, id: string): Promise<boolean> {
  const issue = await move(queryClient, () => client.projects.issues.resolve({ id }))
  if (issue) {
    toast.success(ISSUE_COPY.resolved, {
      ...DIARY_TOAST,
      duration: UNDO_MS,
      action: { label: 'Undo', onClick: () => void reopenIssue(queryClient, id) },
    })
  }
  return issue !== null
}
