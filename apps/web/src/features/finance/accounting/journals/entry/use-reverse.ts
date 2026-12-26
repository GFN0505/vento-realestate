import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { EntryDetail, ReverseEntryInput } from '@vento/shared'
import { apiErrorMessage, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { useRef } from 'react'
import { toast } from 'sonner'
import { refreshApprovals } from '@/features/approvals/use-decide'
import { client } from '@/lib/orpc'
import { entryQuery } from '../journals-queries'
import { refreshJournals, withRetry } from '../manual/journal-queries'
import { type ReversePlace, reversePlace } from './reverse-values'
import { REVERSE_COPY } from './reverse-words'

/** How long to look for who asked before taking the likelier answer (the lost first try). */
const LOOKUP_MS = 4000

/**
 * After a lost answer, "a reversal is waiting" is ours only if the waiting request is: read the
 * entry for its request, then the request for `isOwn`. If either can't be read in time, it's
 * taken as ours, the first try being by far the likelier asker.
 */
async function waitingIsOwn(entryId: string): Promise<boolean> {
  const look = async () => {
    const fresh = await client.accounting.journals.get({ id: entryId })
    const requestId = fresh.reversal?.waitingRequestId
    if (!requestId) return true
    return (await client.approvals.get({ id: requestId })).isOwn
  }
  const late = new Promise<boolean>((resolve) => setTimeout(() => resolve(true), LOOKUP_MS))
  return Promise.race([look().catch(() => true), late])
}

/**
 * Asks for the reversal (plan §5 "Reverse"). A lost answer is tried again; if the retry then hears
 * "a reversal is waiting", it counts as sent when that request is this person's own, and as a
 * refusal (who did ask shows on the entry) when it isn't. The entry comes back with the answer,
 * or (null) is read again.
 */
type Handlers = {
  onSent: () => void
  /** A refusal that belongs on the reverse sheet (under Date, or about the entry). */
  onRefused: (place: Exclude<ReversePlace, 'approval'>, message: string) => void
}

export function useReverse(e: EntryDetail, { onSent, onRefused }: Handlers) {
  const queryClient = useQueryClient()
  const retried = useRef(false)
  const settle = (entry: EntryDetail | null) => {
    const key = entryQuery(e.id).queryKey
    if (entry) queryClient.setQueryData(key, entry)
    else void queryClient.invalidateQueries({ queryKey: key })
    refreshJournals(queryClient)
    refreshApprovals(queryClient)
  }
  return useMutation({
    mutationFn: async (input: ReverseEntryInput) => {
      if (!connection.isOnline()) throw new Error(OFFLINE_SAVE_ERROR)
      retried.current = false
      return withRetry(
        () => client.accounting.journals.reverse(input),
        () => {
          retried.current = true
        },
      )
    },
    onSuccess: (result) => {
      toast.success(result.notice)
      settle(result.entry)
      onSent()
    },
    onError: async (error) => {
      if (retried.current && errorReason(error) === 'reversal_waiting') {
        settle(null)
        if (await waitingIsOwn(e.id)) {
          toast.success(REVERSE_COPY.sent)
          onSent()
        } else onRefused('settled', apiErrorMessage(error))
        return
      }
      const place = reversePlace(error)
      // Anything else stays in the approval sheet, which says it with what was typed kept.
      if (place === 'approval') return
      // Reversed or waiting meanwhile: the entry says so once read again.
      if (place === 'settled') settle(null)
      onRefused(place, apiErrorMessage(error))
    },
  })
}
