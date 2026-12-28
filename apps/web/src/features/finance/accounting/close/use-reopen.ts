import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { CompanyLock, LockResult, ReopenInput } from '@vento/shared'
import { apiErrorMessage, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { toast } from 'sonner'
import { refreshApprovals } from '@/features/approvals/use-decide'
import { client, orpc } from '@/lib/orpc'
import { closeCompanyQuery } from './close-queries'

/**
 * Refusals about the months or the company rather than the request: they go back to the
 * Reopen sheet, the page read again. The rest (offline, a dropped answer) stay on Send.
 */
const BACK = new Set([
  'not_locked',
  'lock_changed',
  'reopen_waiting',
  'approval_pending',
  'books_not_started',
  'entity_archived',
  'not_month_start',
  'no_rule',
])

/**
 * **Send for approval** on Reopen: asks for *Reopen a month* (a sole owner's runs at once). The
 * answer's company lands in the cache: waiting, or already reopened.
 */
export function useReopen(
  c: CompanyLock,
  on: { onDone: (result: LockResult) => void; onRefused: (message: string) => void },
) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: ReopenInput) => {
      if (!connection.isOnline()) return Promise.reject(new Error(OFFLINE_SAVE_ERROR))
      return client.accounting.close.reopen(input)
    },
    onSuccess: (result) => {
      queryClient.setQueryData(closeCompanyQuery(c.entityId).queryKey, result.company)
      void queryClient.invalidateQueries({ queryKey: orpc.accounting.key() })
      refreshApprovals(queryClient)
      toast.success(result.notice)
      on.onDone(result)
    },
    onError: (error) => {
      const reason = errorReason(error)
      if (!reason || !BACK.has(reason)) return
      void queryClient.invalidateQueries({ queryKey: orpc.accounting.close.key() })
      on.onRefused(apiErrorMessage(error))
    },
  })
}
