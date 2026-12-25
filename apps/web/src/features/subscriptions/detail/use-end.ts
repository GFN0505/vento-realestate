import { useQueryClient } from '@tanstack/react-query'
import { END_BLOCKERS, type EndKind, type EndQuote } from '@vento/shared'
import { apiErrorMessage, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { useState } from 'react'
import { toast } from 'sonner'
import { invalidateSales } from '@/features/sales/units/units-queries'
import { client, orpc } from '@/lib/orpc'
import { subscriptionQuery } from '../subscriptions-queries'
import { type EndDraft, type EndProblems, endInput } from './end-values'

/** What ending as `kind` would do, read fresh each time the sheet opens (no stale money). */
export function endQuoteQuery(subscriptionId: string, kind: EndKind) {
  return orpc.sales.subscriptions.endQuote.queryOptions({
    input: { subscriptionId, kind },
    staleTime: 0,
    retry: 1,
  })
}

/** Refusals said at a field rather than in the footer. */
const FIELD_OF: Record<string, keyof EndProblems> = {
  effective_on: 'effectiveOn',
  // The books' start or a locked month (Finance slice 3): said under the date.
  books_before_start: 'effectiveOn',
  books_locked: 'effectiveOn',
  kept_over_received: 'keptAmount',
  change_reason: 'keptReason',
}

/** Refusals the fresh quote then shows on its own (a blocker), so the footer doesn't repeat it. */
const SHOWN_BY_QUOTE = new Set<string>(END_BLOCKERS)

/**
 * **Cancel subscription** / **Mark as defaulted** / **Send for approval**: sends what the sheet
 * showed. A refusal keeps everything typed. When the money moved (`money_received`), the sale
 * changed (`stale`) or something now blocks it, the quote is read again so the sheet shows the new
 * figure or the blocker, and the person asks again on what they now see.
 */
export function useEnd(subscriptionId: string, kind: EndKind, onDone: () => void) {
  const queryClient = useQueryClient()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)

  const refreshQuote = () =>
    queryClient.invalidateQueries({ queryKey: endQuoteQuery(subscriptionId, kind).queryKey })

  async function end(quote: EndQuote, draft: EndDraft): Promise<EndProblems | null> {
    if (pending) return null
    if (!connection.isOnline()) {
      setError(new Error(OFFLINE_SAVE_ERROR))
      return null
    }
    setError(null)
    setPending(true)
    try {
      const out = await client.sales.subscriptions.end(endInput(subscriptionId, quote, draft))
      queryClient.setQueryData(subscriptionQuery(subscriptionId).queryKey, out.subscription)
      // Not awaited: the sheet closes on the answer; the unit grid, lists and Home catch up.
      invalidateSales(queryClient)
      for (const queryKey of [orpc.finance.key(), orpc.approvals.key()]) {
        void queryClient.invalidateQueries({ queryKey })
      }
      toast.success(out.notice)
      onDone()
    } catch (caught) {
      const reason = errorReason(caught)
      const field = reason ? FIELD_OF[reason] : undefined
      if (field) return { [field]: apiErrorMessage(caught) }
      if (reason === 'stale') {
        void queryClient.invalidateQueries({
          queryKey: subscriptionQuery(subscriptionId).queryKey,
        })
      }
      if (reason === 'money_received' || reason === 'stale' || SHOWN_BY_QUOTE.has(reason ?? '')) {
        void refreshQuote()
      }
      if (!SHOWN_BY_QUOTE.has(reason ?? '')) setError(caught)
    } finally {
      setPending(false)
    }
    return null
  }

  return { pending, error, end, clearError: () => setError(null) }
}
