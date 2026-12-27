import { useQuery } from '@tanstack/react-query'
import { dueDateText, type EntryDetail, moneyText } from '@vento/shared'
import { Undo2Icon } from 'lucide-react'
import { approvalPreviewQuery } from '@/features/approvals/send/approval-preview'
import { SendForApprovalSheet } from '@/features/approvals/send/send-for-approval-sheet'
import { JOURNAL_ACTION } from '../manual/journal-queries'

type Props = {
  e: EntryDetail
  on: string
  reason: string
  open: boolean
  onOpenChange: (open: boolean) => void
  pending: boolean
  error: unknown
  onSend: (note: string) => void
  onCloseAutoFocus?: (event: Event) => void
}

/** A reversal waits on its entry: one request per entry (plan §5 "The plug-in"). */
export const reversalSubject = (entryId: string) => ({ type: 'journal_entry', id: entryId })

/**
 * The shared Send for approval for a reversal: the journal, the day and the reason, who approves
 * it, and **Why?** starting with the reason. Cancel goes back to the reverse sheet.
 */
export function SendReversal({
  e,
  on,
  reason,
  open,
  onOpenChange,
  pending,
  error,
  onSend,
  onCloseAutoFocus,
}: Props) {
  const read = useQuery({
    ...approvalPreviewQuery(JOURNAL_ACTION, reversalSubject(e.id)),
    enabled: open,
  })
  const preview = read.data
  const chainState = preview
    ? undefined
    : read.isError
      ? { status: 'failed' as const, onRetry: () => void read.refetch() }
      : { status: 'loading' as const }
  const rows: [string, string][] = [
    ['Company', e.companyName],
    ['Reverses', `${e.number} · ${e.description}`],
    ['Date', dueDateText(on)],
    ['Debits and credits', `${moneyText(e.totalNgn, 'NGN')} each · balanced`],
    ['Reason', reason],
  ]
  return (
    <SendForApprovalSheet
      open={open}
      onOpenChange={onOpenChange}
      lead={<Undo2Icon aria-hidden className="size-5 text-muted-foreground" />}
      summary={
        <dl className="flex flex-col gap-2">
          {rows.map(([k, v]) => (
            <div key={k} className="flex items-baseline justify-between gap-3">
              <dt className="shrink-0 text-muted-foreground">{k}</dt>
              <dd className="min-w-0 text-right font-medium tabular-nums [overflow-wrap:anywhere]">
                {v}
              </dd>
            </div>
          ))}
        </dl>
      }
      chain={preview?.needed ? preview.chain : null}
      blocked={preview?.needed ? preview.blocked : null}
      chainState={chainState}
      initialReason={reason}
      pending={pending}
      error={error}
      onSend={onSend}
      onCloseAutoFocus={onCloseAutoFocus}
    />
  )
}
