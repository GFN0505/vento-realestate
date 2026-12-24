import { useQueryClient } from '@tanstack/react-query'
import { apiErrorMessage, isHandledElsewhere, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { SALES_TOAST } from '../sales-toast'
import { type CallDraft, type CallProblems, checkCall } from './log-call-values'
import { invalidateChase } from './overdue-queries'

export type LogCallState = CallProblems & { form?: string }

/**
 * Log call's save: checks with the shared schema, sends once, and keeps everything typed on any
 * failure. A date the server finds out of the window (past midnight) lands on the date field;
 * an ended or paid-off sale on the form.
 */
export function useLogCall(subscriptionId: string, onDone: () => void) {
  const queryClient = useQueryClient()
  const [pending, setPending] = useState(false)
  const [problems, setProblems] = useState<LogCallState>({})

  async function save(draft: CallDraft): Promise<keyof CallProblems | null> {
    if (pending) return null
    const checked = checkCall(subscriptionId, draft)
    if (!checked.ok) {
      setProblems(checked.problems)
      const first = (['outcome', 'promiseOn', 'note'] as const).find((f) => checked.problems[f])
      return first ?? null
    }
    if (!connection.isOnline()) {
      setProblems({ form: OFFLINE_SAVE_ERROR })
      return null
    }
    setPending(true)
    setProblems({})
    try {
      await client.sales.calls.log(checked.input)
      invalidateChase(queryClient)
      toast.success('Call logged', SALES_TOAST)
      onDone()
      return null
    } catch (error) {
      if (isHandledElsewhere(error)) return null
      if (errorReason(error) === 'promise_date') {
        setProblems({ promiseOn: apiErrorMessage(error) })
        return 'promiseOn'
      }
      setProblems({ form: apiErrorMessage(error) })
      return null
    } finally {
      setPending(false)
    }
  }

  return { pending, problems, setProblems, save }
}
