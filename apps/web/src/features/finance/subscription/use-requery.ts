import { useQueryClient } from '@tanstack/react-query'
import {
  REQUERY_ASKED_MESSAGE,
  type RequeryOutput,
  requeryFoundMessage,
  requeryTooSoonMessage,
} from '@vento/shared'
import { apiErrorMessage, errorReason } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { dataString } from '@vento/ui/lib/error-data'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { client, orpc } from '@/lib/orpc'
import { subscriptionReceiptsQuery } from '../receipts/receipts-queries'
import { lagosTime, REQUERY_COPY } from './requery-words'

/** Paystack's rule: one Requery per account every 10 minutes (plan §2 rule 14). */
const EVERY_MS = 10 * 60_000

/** When each sale may be asked again, so reopening the sheet still knows (this tab only). */
const nextAsk = new Map<string, number>()

export type RequeryResult =
  | { kind: 'asked'; paidOn: string }
  | { kind: 'found'; paidOn: string; receipts: { id: string; number: string }[] }

/** A refusal about the day goes under the field; anything else under the button. */
export type RequeryProblem = { field: boolean; message: string }

/**
 * Check for a missed transfer: asks once at a time, says what Paystack did (inline and as a
 * toast), and holds the button until Paystack can be asked again, with the time in the words.
 */
export function useRequery(subscriptionId: string) {
  const queryClient = useQueryClient()
  const [pending, setPending] = useState(false)
  const [result, setResult] = useState<RequeryResult | null>(null)
  const [problem, setProblem] = useState<RequeryProblem | null>(null)
  const [until, setUntil] = useState(() => nextAsk.get(subscriptionId) ?? 0)
  const running = useRef(false)
  const waiting = until > Date.now()
  // Once the wait is over the button comes back by itself.
  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => setUntil(0), until - Date.now())
    return () => clearTimeout(timer)
  }, [waiting, until])

  const hold = (at: number) => {
    nextAsk.set(subscriptionId, at)
    setUntil(at)
  }

  async function ask(paidOn: string) {
    if (running.current) return
    if (!connection.isOnline()) return setProblem({ field: false, message: REQUERY_COPY.offline })
    running.current = true
    setPending(true)
    setProblem(null)
    setResult(null)
    try {
      const out: RequeryOutput = await client.paystack.requery({ subscriptionId, paidOn })
      hold(Date.now() + EVERY_MS)
      if (out.status === 'found') {
        const message = requeryFoundMessage(out.receipts.map((r) => r.number))
        setResult({ kind: 'found', paidOn, receipts: out.receipts })
        toast.success(message)
        void queryClient.invalidateQueries({
          queryKey: subscriptionReceiptsQuery(subscriptionId).queryKey,
        })
        void queryClient.invalidateQueries({ queryKey: orpc.sales.subscriptions.get.key() })
      } else {
        setResult({ kind: 'asked', paidOn })
        toast.success(REQUERY_ASKED_MESSAGE)
      }
    } catch (error) {
      const reason = errorReason(error)
      if (reason === 'requery_too_soon') {
        const at = Date.parse(dataString(error, 'retryAt') ?? '')
        if (Number.isFinite(at)) hold(at)
      }
      setProblem({
        field: reason === 'date_in_future' || reason === 'date_before_sale',
        message: apiErrorMessage(error),
      })
    } finally {
      running.current = false
      setPending(false)
    }
  }

  return {
    ask,
    pending,
    result,
    problem,
    /** Paystack can't be asked yet: the words say when. */
    tooSoon: waiting ? requeryTooSoonMessage(lagosTime(new Date(until))) : null,
    clearProblem: () => setProblem(null),
  }
}
