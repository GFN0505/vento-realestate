import { useQueryClient } from '@tanstack/react-query'
import { BILL_VOID_REASON_MIN } from '@vento/shared'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { invalidateTaxes } from './taxes-queries'

/**
 * Sends a remittance's reversal for approval with the reason typed (decision 0086). Nothing
 * changes until the last approval. A refusal (already reversed, a reversal waiting, today locked,
 * an account switched off, no rule) keeps the reason and reads Taxes again behind the sheet.
 */
export function useReverseRemittance(remittanceId: string, onDone: () => void) {
  const queryClient = useQueryClient()
  const [problem, setProblem] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [pending, setPending] = useState(false)

  async function send(reason: string, focusReason: () => void) {
    if (pending) return
    const text = reason.trim()
    if (text.length < BILL_VOID_REASON_MIN) {
      setProblem(`Say why in at least ${BILL_VOID_REASON_MIN} characters, e.g. Wrong reference.`)
      focusReason()
      return
    }
    setProblem(null)
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    setError(null)
    setPending(true)
    try {
      const out = await client.finance.taxes.reverseRemittance({ remittanceId, reason: text })
      // "Sent to Olumide Bankole for approval".
      toast.success(out.notice)
      invalidateTaxes(queryClient)
      onDone()
    } catch (caught) {
      setError(caught)
      invalidateTaxes(queryClient)
    } finally {
      setPending(false)
    }
  }

  return { send, problem, error, pending }
}
