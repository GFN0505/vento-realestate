import { ORPCError } from '@orpc/client'
import { useQueryClient } from '@tanstack/react-query'
import type { ReceiptDraft, RecordReceiptOutput } from '@vento/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { apiErrorMessage, OFFLINE_SAVE_ERROR } from '@/lib/api-errors'
import { connection } from '@/lib/connection'
import { errorReason } from '@/lib/error-data'
import { client, orpc } from '@/lib/orpc'
import { canShareFiles, followLink, shareLinkedPdf } from '@/lib/pdf-share'
import { firstName } from '../receipts/receipt-words'
import { moneyKeys } from '../receipts/receipts-queries'
import { rememberAccount } from './account-memory'
import { parseRecord, type RecordValues } from './record-values'

export type Duplicate = { id: string; number: string; message: string }

/** The match a `possible_duplicate_receipt` carries ("RCT-0031 has the same reference…"). */
function duplicateOf(error: unknown): Duplicate | null {
  if (!(error instanceof ORPCError) || errorReason(error) !== 'possible_duplicate_receipt')
    return null
  const match = (error.data as { receipt?: { id?: unknown; number?: unknown } }).receipt
  if (typeof match?.id !== 'string' || typeof match.number !== 'string') return null
  return { id: match.id, number: match.number, message: error.message }
}

/** After commit: the toast says what happened to the email, with Share (phones) or Download. */
function recordedToast(out: RecordReceiptOutput, d: ReceiptDraft) {
  const r = out.receipt
  const first = firstName(r.buyerName)
  const share = {
    label: canShareFiles() ? 'Share' : 'Download PDF',
    onClick: () =>
      void client.finance.receipts
        .pdfLink({ id: r.id })
        .then((link) =>
          canShareFiles()
            ? shareLinkedPdf(link, `Receipt ${r.number} · ${r.unitNumber} · ${r.buyerName}`)
            : followLink(link.url),
        )
        .catch((error: unknown) => toast.error(apiErrorMessage(error))),
  }
  const activated =
    d.subscription.status === 'offered' && out.subscriptionStatus === 'active'
      ? `${d.subscription.number} is now active.`
      : out.subscriptionStatus === 'completed' && d.subscription.status !== 'completed'
        ? `${d.subscription.number} is fully paid.`
        : undefined
  if (out.emailed === 'failed') {
    toast.warning(`${r.number} recorded. The receipt wasn't emailed. Share it or try again.`, {
      action: share,
      description: activated,
    })
    return
  }
  const emailed = out.emailed === 'sent' ? ` · emailed to ${first}` : ''
  toast.success(`${r.number} recorded${emailed}`, { action: share, description: activated })
}

/**
 * Recording, once per sheet: the `requestKey` is made when the sheet opens, so a double tap or a
 * retry after a dropped connection records the money once. Refusals keep everything typed: a
 * possible duplicate offers **Record anyway**; a changed allocation reloads the rows.
 */
export function useRecord(
  d: ReceiptDraft,
  today: string,
  onDone: (out: RecordReceiptOutput) => void,
) {
  const queryClient = useQueryClient()
  const [requestKey] = useState(() => crypto.randomUUID())
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [duplicate, setDuplicate] = useState<Duplicate | null>(null)

  async function record(
    values: RecordValues,
    anyway: string | null,
  ): Promise<{ problems: Record<string, string> } | null> {
    if (pending) return null
    const parsed = parseRecord(d, values, { requestKey, duplicateOf: anyway, today })
    if (!parsed.ok) return { problems: parsed.problems }
    if (!connection.isOnline()) {
      setError(new Error(OFFLINE_SAVE_ERROR))
      return null
    }
    setError(null)
    setPending(true)
    try {
      const out = await client.finance.receipts.record(parsed.input)
      rememberAccount(values.collectionAccountId)
      setDuplicate(null)
      await Promise.all(moneyKeys().map((queryKey) => queryClient.invalidateQueries({ queryKey })))
      if (!out.held) recordedToast(out, d)
      onDone(out)
    } catch (caught) {
      const match = duplicateOf(caught)
      if (match) setDuplicate(match)
      else setError(caught)
      if (errorReason(caught) === 'allocation_changed') {
        // Fresh rows: the preview shows what the money would do now.
        void queryClient.invalidateQueries({
          queryKey: orpc.finance.receipts.draft.key({
            input: { subscriptionId: d.subscription.id },
          }),
        })
      }
    } finally {
      setPending(false)
    }
    return null
  }

  return {
    pending,
    error,
    duplicate,
    record,
    clearDuplicate: () => setDuplicate(null),
  }
}
