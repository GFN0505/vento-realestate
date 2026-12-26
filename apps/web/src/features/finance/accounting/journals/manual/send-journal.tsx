import { useQuery } from '@tanstack/react-query'
import { type JournalDraft, moneyText } from '@vento/shared'
import { ScaleIcon } from 'lucide-react'
import { useRef } from 'react'
import { approvalPreviewQuery } from '@/features/approvals/send/approval-preview'
import { SendForApprovalSheet } from '@/features/approvals/send/send-for-approval-sheet'
import { linesText } from '../../books/opening-words'
import { approvalSubject, JOURNAL_ACTION } from './journal-queries'
import { journalDateText } from './journal-words'

type Props = {
  /** The draft as just saved: the request is for it. */
  draft: JournalDraft | null
  open: boolean
  onOpenChange: (open: boolean) => void
  pending: boolean
  error: unknown
  onSend: (note: string) => void
}

/**
 * Send for approval (plan §7): what will post, line by line, who approves it ("Needs approval by
 * Finance or Owner") and **Why?**, which starts with the reason (or else the description). With no rule, or nobody else to
 * approve, the chain's refusal shows and Send stays off.
 */
export function SendJournal({ draft, open, onOpenChange, pending, error, onSend }: Props) {
  const read = useQuery({
    ...approvalPreviewQuery(JOURNAL_ACTION, approvalSubject(draft?.id ?? '')),
    enabled: open && draft !== null,
  })
  const preview = read.data
  // What was typed in Why? survives the sheet closing or the preview changing what it shows.
  const why = useRef<string | null>(null)
  const chainState = preview
    ? undefined
    : read.isError
      ? { status: 'failed' as const, onRetry: () => void read.refetch() }
      : { status: 'loading' as const }
  return (
    <SendForApprovalSheet
      open={open && draft !== null}
      onOpenChange={onOpenChange}
      lead={<ScaleIcon aria-hidden className="size-5 text-muted-foreground" />}
      summary={draft && <Summary draft={draft} />}
      chain={preview?.needed ? preview.chain : null}
      blocked={preview?.needed ? preview.blocked : null}
      chainState={chainState}
      initialReason={why.current ?? draft?.reason ?? draft?.description ?? ''}
      onReasonChange={(text) => {
        why.current = text
      }}
      pending={pending}
      error={error}
      onSend={onSend}
    />
  )
}

function Summary({ draft }: { draft: JournalDraft }) {
  const amount = moneyText(draft.totals.debits, 'NGN')
  const rows: [string, string][] = [
    ['Company', draft.companyName],
    ['Date', journalDateText(draft.entryOn)],
    ['Journal', draft.description],
    ['Lines', linesText(draft.lines.length)],
    ['Debits and credits', `${amount} each · balanced`],
    ...(draft.reason ? [['Reason', draft.reason] as [string, string]] : []),
  ]
  return (
    <div className="flex flex-col gap-3">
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
      <ul aria-label="Lines" className="flex flex-col gap-1.5 border-t pt-3">
        {draft.lines.map((l) => (
          <li key={l.id} className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <span className="text-muted-foreground">{l.side === 'debit' ? 'Dr ' : 'Cr '}</span>
              {l.code} {l.accountName}
            </span>
            <span className="shrink-0 font-medium tabular-nums">{moneyText(l.ngn, 'NGN')}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
