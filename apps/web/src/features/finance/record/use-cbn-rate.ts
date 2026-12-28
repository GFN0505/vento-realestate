import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { RateRef, ReceiptDraft } from '@vento/shared'
import { useEffect } from 'react'
import { orpc } from '@/lib/orpc'
import { useDebouncedValue } from '@/lib/use-debounced-value'

const DAY = /^\d{4}-\d{2}-\d{2}$/

/** Where the received-on day's CBN rate stands. */
export type CbnLookup =
  /** Nothing to ask: a naira plan, or no day yet. */
  | { state: 'idle' }
  /** The day settles, or its rate is being asked: Record waits for it. */
  | { state: 'checking'; day: string }
  | { state: 'ready'; cbn: RateRef | null }
  /** The question failed twice: the sheet falls back and says so. */
  | { state: 'failed' }

/**
 * The CBN rate offered for the received-on day (Finance slice 7 plan §7). Today's comes with the
 * draft; another day is asked once the date settles (300 ms) and kept per day while the sheet is
 * open. Closing the sheet forgets them all, so a rate withdrawn meanwhile is asked about again.
 */
export function useCbnRate(d: ReceiptDraft, on: string, today: string): CbnLookup {
  const queryClient = useQueryClient()
  const day = useDebouncedValue(on, 300)
  const foreign = d.currency !== 'NGN'
  const asks = foreign && DAY.test(day) && day < today
  const answer = useQuery({
    ...orpc.finance.receipts.rate.queryOptions({
      input: { subscriptionId: d.subscription.id, on: day },
      staleTime: Number.POSITIVE_INFINITY,
      retry: 1,
      retryDelay: 500,
    }),
    enabled: asks,
  })
  useEffect(
    () => () => queryClient.removeQueries({ queryKey: orpc.finance.receipts.rate.key() }),
    [queryClient],
  )
  if (!foreign || !DAY.test(on) || on > today) return { state: 'idle' }
  if (on === today) return { state: 'ready', cbn: d.cbnRate }
  if (day !== on || answer.isPending) return { state: 'checking', day: on }
  if (answer.isError) return { state: 'failed' }
  return { state: 'ready', cbn: answer.data.cbn }
}
