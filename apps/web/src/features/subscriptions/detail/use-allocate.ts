import { useQueryClient } from '@tanstack/react-query'
import type { AllocateOutput, SubscriptionDetail } from '@vento/shared'
import { apiErrorMessage, isHandledElsewhere, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { useState } from 'react'
import { toast } from 'sonner'
import { SALES_TOAST } from '@/features/sales/sales-toast'
import { invalidateSales } from '@/features/sales/units/units-queries'
import { subscriptionQuery } from '../subscriptions-queries'
import type { AllocateToast } from './allocation-words'

type Run = () => Promise<AllocateOutput>

/**
 * Issue allocation letter and Reissue letter: one call, the page updated from the answer (the
 * sale as it now reads), every Sales read refreshed, and the toast. A refusal stays in the dialog
 * in the server's words, and the page re-reads so its reason shows too. **Share** in the toast
 * hands the new letter to the phone (`onShare`).
 */
export function useAllocate(
  s: SubscriptionDetail,
  toastOf: (out: AllocateOutput) => AllocateToast,
  onShare: (version: number) => void,
) {
  const queryClient = useQueryClient()
  const [pending, setPending] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  async function run(call: Run): Promise<boolean> {
    if (pending) return false
    if (!connection.isOnline()) {
      setProblem(OFFLINE_SAVE_ERROR)
      return false
    }
    setPending(true)
    setProblem(null)
    try {
      const out = await call()
      queryClient.setQueryData(subscriptionQuery(s.id).queryKey, out.subscription)
      invalidateSales(queryClient)
      const said = toastOf(out)
      const version = out.letter.version
      const action = said.share ? { label: 'Share', onClick: () => onShare(version) } : undefined
      toast[said.tone](said.text, { ...SALES_TOAST, action })
      return true
    } catch (error) {
      if (!isHandledElsewhere(error)) setProblem(apiErrorMessage(error))
      // Stale or no longer ready: the page shows the sale as it is now, with its reason.
      if (errorReason(error) !== null) void queryClient.invalidateQueries(subscriptionQuery(s.id))
      return false
    } finally {
      setPending(false)
    }
  }

  return { pending, problem, clear: () => setProblem(null), run }
}
