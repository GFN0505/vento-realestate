import { ORPCError } from '@orpc/client'
import { useQueryClient } from '@tanstack/react-query'
import { RESCHEDULE_BLOCKERS, type RequestRescheduleInput } from '@vento/shared'
import { apiErrorMessage, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { useState } from 'react'
import { toast } from 'sonner'
import { invalidateSales } from '@/features/sales/units/units-queries'
import { client, orpc } from '@/lib/orpc'
import { subscriptionQuery } from '../../subscriptions-queries'
import type { RescheduleField, RescheduleProblems } from './reschedule-values'

/** The sheet's read: rows with what's paid, defaults, blockers; fresh each time it opens. */
export function rescheduleStartQuery(subscriptionId: string, again: string | undefined) {
  return orpc.sales.reschedules.start.queryOptions({
    input: again ? { subscriptionId, again } : { subscriptionId },
    staleTime: 0,
    // Once on a lost connection; never on a refusal (a bad **Ask again** id), which won't change.
    retry: (count, error) => count < 1 && !(error instanceof ORPCError && error.status < 500),
  })
}

/** Refusals said at a field rather than in the footer (BAD_REQUEST codes, never the words). */
const FIELD_OF: Record<string, RescheduleField> = {
  months: 'months',
  too_small: 'months',
  next_due_on: 'nextDueOn',
  reason_required: 'note',
}

/** Refusals the fresh read then shows as its blocker, so the footer doesn't say it twice. */
const SHOWN_BY_START = new Set<string>([...RESCHEDULE_BLOCKERS, 'approval_pending'])

/** The sale or its money moved: read both again, keep what was typed. */
const REREAD = new Set<string>([...SHOWN_BY_START, 'stale', 'schedule_changed'])

/**
 * **Send for approval** (J-SAL-05): sends what the sheet showed with the preview's digest. A
 * refusal keeps everything typed. When a payment landed (`schedule_changed`), the sale changed
 * (`stale`) or something now blocks it, the sheet's read and the sale are fetched again, so the
 * preview rebuilds on today's rows and the person sends on what they now see.
 */
export function useReschedule(
  subscriptionId: string,
  again: string | undefined,
  onDone: () => void,
) {
  const queryClient = useQueryClient()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)

  async function send(input: RequestRescheduleInput): Promise<RescheduleProblems | null> {
    if (pending) return null
    if (!connection.isOnline()) {
      setError(new Error(OFFLINE_SAVE_ERROR))
      return null
    }
    setError(null)
    setPending(true)
    try {
      const out = await client.sales.reschedules.request(input)
      queryClient.setQueryData(subscriptionQuery(subscriptionId).queryKey, out.subscription)
      // Not awaited: the sheet closes on the answer; lists, Approvals and Home catch up.
      invalidateSales(queryClient)
      void queryClient.invalidateQueries({ queryKey: orpc.approvals.key() })
      toast.success(out.notice)
      onDone()
    } catch (caught) {
      const reason = errorReason(caught) ?? ''
      const field = FIELD_OF[reason]
      if (field) return { [field]: apiErrorMessage(caught) }
      if (REREAD.has(reason)) {
        for (const queryKey of [
          rescheduleStartQuery(subscriptionId, again).queryKey,
          subscriptionQuery(subscriptionId).queryKey,
        ]) {
          void queryClient.invalidateQueries({ queryKey })
        }
      }
      if (!SHOWN_BY_START.has(reason)) setError(caught)
    } finally {
      setPending(false)
    }
    return null
  }

  return { pending, error, send }
}
