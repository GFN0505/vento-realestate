import { ORPCError } from '@orpc/client'
import { useQueryClient } from '@tanstack/react-query'
import { moneyText, type ReceiptDraft, type RecordReceiptOutput } from '@vento/shared'
import { apiErrorMessage, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { useState } from 'react'
import { toast } from 'sonner'
import { client, orpc } from '@/lib/orpc'
import { canShareFiles, followLink, shareLinkedPdf } from '@/lib/pdf-share'
import { firstName } from '../receipts/receipt-words'
import { moneyKeys } from '../receipts/receipts-queries'
import { rememberAccount } from './account-memory'
import { outcomeLines } from './outcome-words'
import { parseRecord, type RecordValues } from './record-values'

/** Refusals about the received date (Finance slices 2 and 3), said at the field. */
const DATE_REASONS = new Set(['books_before_start', 'books_locked'])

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
function recordedToast(out: RecordReceiptOutput, outcome: string[]) {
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
  const description = outcome.length > 0 ? outcome.join(' ') : undefined
  const what = `${r.number} · ${moneyText(r.amount, r.currency)} recorded`
  if (out.emailed === 'failed') {
    toast.warning(`${what}. The receipt wasn't emailed. Share it or try again.`, {
      action: share,
      description,
    })
    return
  }
  const emailed = out.emailed === 'sent' ? ` · emailed to ${first}` : ''
  toast.success(`${what}${emailed}`, { action: share, description })
}

/**
 * Recording, once per sheet: the `requestKey` is made when the sheet opens, so a double tap or a
 * retry after a dropped connection records the money once. Refusals keep everything typed: a
 * possible duplicate offers **Record anyway**; a changed allocation reloads the rows.
 */
export function useRecord(
  d: ReceiptDraft,
  today: string,
  onDone: (out: RecordReceiptOutput, outcome: string[]) => void,
) {
  const queryClient = useQueryClient()
  const [requestKey] = useState(() => crypto.randomUUID())
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [duplicate, setDuplicate] = useState<Duplicate | null>(null)

  async function record(
    values: RecordValues,
    anyway: string | null,
    notice: { id: string; seen: boolean } | null = null,
  ): Promise<{ problems: Record<string, string> } | null> {
    if (pending) return null
    const parsed = parseRecord(d, values, { requestKey, duplicateOf: anyway, today, notice })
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
      const outcome = outcomeLines(d, values, out)
      if (!out.held) recordedToast(out, outcome)
      onDone(out, outcome)
    } catch (caught) {
      // The books' start or a locked month: said under the date, with everything typed kept.
      if (DATE_REASONS.has(errorReason(caught) ?? '')) {
        return { problems: { receivedOn: apiErrorMessage(caught) } }
      }
      const match = duplicateOf(caught)
      if (match) setDuplicate(match)
      else setError(caught)
      // Another receipt answered the notice meanwhile: its sheet and list read it again.
      if (errorReason(caught) === 'notice_closed') {
        void queryClient.invalidateQueries({ queryKey: orpc.payments.key() })
      }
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
