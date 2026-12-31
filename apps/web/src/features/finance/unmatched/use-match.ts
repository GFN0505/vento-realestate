import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { ResolveUnmatchedOutput, UnmatchedItem } from '@vento/shared'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { client, orpc } from '@/lib/orpc'
import { moneyKeys } from '../receipts/receipts-queries'
import { matchPreviewQuery } from './unmatched-queries'

/** After a match, a note or a close: the queue, the receipts, the sale and the checklist. */
export async function invalidateQueue(queryClient: ReturnType<typeof useQueryClient>) {
  await Promise.all(
    // The whole of Accounting: the receipt's journal, the ledger, the close and the reports.
    [orpc.paystack.key(), orpc.checklist.key(), orpc.accounting.key(), ...moneyKeys()].map(
      (queryKey) => queryClient.invalidateQueries({ queryKey }),
    ),
  )
}

/**
 * **Match and issue receipt** (plan §2 rule 6): the preview for the picked sale, then the receipt
 * with the preview's digest. Once at a time; a retry after a dropped connection answers the same
 * receipt (the server's replay). A changed allocation reads the preview again in place; someone
 * else matching it first reads the payment again, so its new state shows.
 */
export function useMatch(
  item: UnmatchedItem,
  sale: string | undefined,
  onIssued: (out: ResolveUnmatchedOutput) => void,
) {
  const queryClient = useQueryClient()
  const preview = useQuery({
    ...matchPreviewQuery(item.id, sale ?? ''),
    enabled: sale !== undefined,
  })
  // Matched or closed by someone else before the preview: say who, and read the payment again.
  const gone = errorReason(preview.error) === 'unmatched_not_open' ? preview.errorUpdatedAt : 0
  useEffect(() => {
    if (!gone) return
    if (preview.error instanceof Error) toast.warning(preview.error.message)
    void invalidateQueue(queryClient)
  }, [gone, preview.error, queryClient])
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)
  /** "SUB-0142 changed since you looked. Check the allocation again." */
  const [changed, setChanged] = useState<string | null>(null)
  // State lags a fast second tap; the ref doesn't.
  const running = useRef(false)

  async function submit() {
    const digest = preview.data?.digest
    if (running.current || !sale || !digest) return
    if (!connection.isOnline()) {
      setError(new Error(OFFLINE_SAVE_ERROR))
      return
    }
    running.current = true
    setPending(true)
    setError(null)
    setChanged(null)
    try {
      const out = await client.paystack.resolveUnmatched({
        id: item.id,
        subscriptionId: sale,
        expectedAllocation: digest,
      })
      await invalidateQueue(queryClient)
      onIssued(out)
    } catch (caught) {
      const reason = errorReason(caught)
      if (reason === 'allocation_changed') {
        setChanged(caught instanceof Error ? caught.message : null)
        void preview.refetch()
      } else {
        setError(caught)
        // Matched or closed by someone else meanwhile: the payment reads again with who did it,
        // and the panel goes with it, so the words go in a toast.
        if (reason === 'unmatched_not_open') {
          if (caught instanceof Error) toast.warning(caught.message)
          void invalidateQueue(queryClient)
        }
      }
    } finally {
      running.current = false
      setPending(false)
    }
  }

  return {
    preview,
    pending,
    error,
    changed,
    submit,
    /** A new pick starts clean. */
    reset: () => {
      setError(null)
      setChanged(null)
    },
  }
}
