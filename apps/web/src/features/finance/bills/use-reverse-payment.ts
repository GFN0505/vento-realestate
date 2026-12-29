import { useQueryClient } from '@tanstack/react-query'
import { BILL_VOID_REASON_MIN, type Bill, type BillPayment } from '@vento/shared'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { billQuery, invalidateBills } from './bills-queries'

/**
 * Sends a payment's reversal for approval with the reason typed. A refusal keeps the reason; a
 * stale bill is read again behind the sheet and Send waits for that read.
 */
export function useReversePayment(bill: Bill, payment: BillPayment, onDone: () => void) {
  const queryClient = useQueryClient()
  const [problem, setProblem] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [pending, setPending] = useState(false)
  // Refused on the version it read: Send waits for the page's fresh read before it can go again.
  const [staleAt, setStaleAt] = useState<number | null>(null)
  const stale = errorReason(error) === 'stale'

  async function send(reason: string, focusReason: () => void) {
    if (pending) return
    const text = reason.trim()
    if (text.length < BILL_VOID_REASON_MIN) {
      setProblem(`Say why in at least ${BILL_VOID_REASON_MIN} characters, e.g. Paid twice.`)
      focusReason()
      return
    }
    setProblem(null)
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    setError(null)
    setPending(true)
    try {
      const out = await client.finance.bills.reversePayment({
        paymentId: payment.id,
        billVersion: bill.version,
        reason: text,
      })
      queryClient.setQueryData(billQuery(out.bill.id).queryKey, out.bill)
      invalidateBills(queryClient)
      // "Sent to Aisha Bello for approval".
      toast.success(out.notice)
      onDone()
    } catch (caught) {
      setError(caught)
      if (errorReason(caught) === 'stale') setStaleAt(bill.version)
      // Someone changed it: the page reads it again behind the sheet, the reason stays.
      void queryClient.invalidateQueries({ queryKey: billQuery(bill.id).queryKey })
    } finally {
      setPending(false)
    }
  }

  return {
    send,
    problem,
    error,
    pending,
    stale,
    waitingForLatest: stale && staleAt === bill.version,
  }
}
