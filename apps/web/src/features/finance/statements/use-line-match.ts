import { ORPCError } from '@orpc/client'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  type MatchLineOutput,
  possibleDuplicateData,
  type ReceiptFx,
  type StatementLineRow,
} from '@vento/shared'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { client, orpc } from '@/lib/orpc'
import { refreshStatements } from './statement-queries'

/** The receipt a possible duplicate names, so the sheet can offer **Link** to it. */
export function duplicateOf(error: unknown): { id: string; number: string } | null {
  if (errorReason(error) !== 'possible_duplicate_receipt') return null
  const read = possibleDuplicateData.safeParse((error as { data?: unknown }).data)
  return read.success ? { id: read.data.receipt.id, number: read.data.receipt.number } : null
}

/**
 * **Match and issue receipt** on a statement line (plan §2 rules 7–8): the preview for the picked
 * sale (the receipt's date, where the money goes, cash or transfer), then the receipt with the
 * preview's digest. A foreign account waits for its rate. Once at a time; a changed allocation
 * reads the preview again in place; someone else matching the line first reads the page again.
 */
export function useLineMatch(
  line: StatementLineRow,
  sale: string | undefined,
  fx: ReceiptFx | null,
  onIssued: (out: MatchLineOutput) => void,
) {
  const queryClient = useQueryClient()
  const foreign = line.currency !== 'NGN'
  // Set the moment the receipt is issued, before the page reads again.
  const [issued, setIssued] = useState(false)
  const preview = useQuery({
    ...orpc.statements.matchPreview.queryOptions({
      input: { lineId: line.id, subscriptionId: sale ?? '', fx },
      staleTime: 0,
      // A refusal (the line matched meanwhile) is an answer, not a blip: only a failed request
      // is tried again.
      retry: (count, error) => count < 1 && !(error instanceof ORPCError),
    }),
    // Matched (here or by someone else): nothing more to preview.
    enabled: !issued && line.match === null && sale !== undefined && (!foreign || fx !== null),
  })
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [changed, setChanged] = useState<string | null>(null)
  const running = useRef(false)

  async function submit(emailReceipt: boolean) {
    const digest = preview.data?.digest
    if (running.current || !sale || !digest) return
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    running.current = true
    setPending(true)
    setError(null)
    setChanged(null)
    try {
      const out = await client.statements.matchLine({
        lineId: line.id,
        subscriptionId: sale,
        expectedAllocation: digest,
        fx,
        emailReceipt,
      })
      setIssued(true)
      await queryClient.cancelQueries({ queryKey: orpc.statements.matchPreview.key() })
      await refreshStatements(queryClient)
      onIssued(out)
    } catch (caught) {
      const reason = errorReason(caught)
      if (reason === 'allocation_changed') {
        setChanged(caught instanceof Error ? caught.message : null)
        void preview.refetch()
      } else {
        setError(caught)
        if (reason === 'line_not_open') {
          if (caught instanceof Error) toast.warning(caught.message)
          void refreshStatements(queryClient)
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
    reset: () => {
      setError(null)
      setChanged(null)
    },
  }
}

export type LineMatch = ReturnType<typeof useLineMatch>
