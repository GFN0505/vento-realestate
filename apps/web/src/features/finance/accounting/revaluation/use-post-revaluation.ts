import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import type { PostRevaluationInput, RunSummary } from '@vento/shared'
import { apiErrorMessage, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { refreshAfterRun } from './revaluation-queries'
import { openEntryText } from './revaluation-words'

/**
 * Why a post didn't go through: the figures moved (look again), it can't post now (the reason
 * stays), or the answer was lost (the same Post can be tried again).
 */
export type PostRefusal = { kind: 'changed' | 'settled' | 'again'; message: string }

/**
 * **Post revaluation** (decision 0078): one entry, no approval. The toast names the entry with
 * **Open JE-0231**; the page, the checklist, the ledger views and the bank balances read again.
 * Money waits for the server: nothing changes on screen until it answers.
 */
export function usePostRevaluation(on: {
  onPosted: (run: RunSummary) => void
  onRefused: (r: PostRefusal) => void
}) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  return useMutation({
    mutationFn: (input: PostRevaluationInput) => {
      if (!connection.isOnline()) return Promise.reject(new Error(OFFLINE_SAVE_ERROR))
      return client.accounting.fx.revaluation.post(input)
    },
    onSuccess: ({ run, notice }, input) => {
      void refreshAfterRun(queryClient)
      toast.success(notice, {
        action: {
          label: openEntryText(run.number),
          onClick: () =>
            void navigate({
              to: '/finance/accounting/journals/{-$entryId}',
              params: { entryId: run.entryId },
              search: { entity: input.entityId },
            }),
        },
      })
      on.onPosted(run)
    },
    onError: (error) => {
      const reason = errorReason(error)
      const message = apiErrorMessage(error)
      // Whatever it was, the page reads the figures again under the sheet.
      void refreshAfterRun(queryClient)
      if (reason === 'revaluation_changed') return on.onRefused({ kind: 'changed', message })
      // A dropped connection has no reason: the same Post can be tried again.
      on.onRefused({ kind: reason ? 'settled' : 'again', message })
    },
  })
}
