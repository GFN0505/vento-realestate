import { useQueryClient } from '@tanstack/react-query'
import type { RefundSummary } from '@vento/shared'
import { apiErrorMessage, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { moneyKeys } from '../receipts/receipts-queries'
import { rememberAccount } from '../record/account-memory'
import { refundQuery } from './refund-queries'
import { parseRefund, REASON_FIELDS, type RefundValues } from './refund-values'
import { REFUND_COPY } from './refund-words'

/**
 * Recording a refund payment, once per sheet: the `requestKey` is made when the sheet opens, so a
 * double tap or a retry after a dropped connection records the payment once. A refusal keeps
 * everything typed; `over_due` (someone else paid part of it meanwhile) reloads the refund so the
 * sheet shows what is left now.
 */
export function useRecordRefund(
  r: RefundSummary,
  subscriptionId: string,
  o: { today: string; endedOn: string | null; number: string; onDone: () => void },
) {
  const queryClient = useQueryClient()
  const [requestKey] = useState(() => crypto.randomUUID())
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)

  async function record(values: RefundValues): Promise<Record<string, string> | null> {
    if (pending) return null
    const parsed = parseRefund(r, values, {
      requestKey,
      today: o.today,
      endedOn: o.endedOn,
      number: o.number,
    })
    if (!parsed.ok) return parsed.problems
    if (!connection.isOnline()) {
      setError(new Error(OFFLINE_SAVE_ERROR))
      return null
    }
    setError(null)
    setPending(true)
    try {
      const out = await client.finance.refunds.recordPayment(parsed.input)
      rememberAccount(values.collectionAccountId)
      queryClient.setQueryData(refundQuery(subscriptionId).queryKey, out.refund)
      // Not awaited: the sheet closes on the answer; the sale and lists catch up behind it.
      for (const queryKey of moneyKeys()) void queryClient.invalidateQueries({ queryKey })
      toast.success(REFUND_COPY.recorded(out.payment.amount, out.payment.currency))
      o.onDone()
    } catch (caught) {
      const reason = errorReason(caught)
      if (reason === 'over_due') {
        void queryClient.invalidateQueries({ queryKey: refundQuery(subscriptionId).queryKey })
      }
      // A refusal about one field is said at that field; anything else goes in the footer.
      const field = reason ? REASON_FIELDS[reason] : undefined
      if (field) return { [field]: apiErrorMessage(caught) }
      setError(caught)
    } finally {
      setPending(false)
    }
    return null
  }

  return { pending, error, record }
}
