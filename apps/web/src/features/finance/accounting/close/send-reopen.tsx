import { useQuery } from '@tanstack/react-query'
import { type CompanyLock, monthsText } from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { apiErrorMessage } from '@vento/ui/lib/api-errors'
import { LockOpenIcon } from 'lucide-react'
import type { RefObject } from 'react'
import { approvalPreviewQuery } from '@/features/approvals/send/approval-preview'
import { SendForApprovalSheet } from '@/features/approvals/send/send-for-approval-sheet'
import { PERIOD_REOPEN } from './close-waiting'
import { afterReopenText } from './close-words'

type Props = {
  c: CompanyLock
  from: string
  reason: string
  open: boolean
  onOpenChange: (open: boolean) => void
  pending: boolean
  error: unknown
  onSend: (note: string | undefined) => void
  onCloseAutoFocus: (event: Event) => void
  /** The only owner's confirm hands focus here once it closes. */
  confirmFocus: RefObject<HTMLElement | null>
}

/** A reopen waits on the company's books: one request per company (plan §6). */
export const reopenSubject = (entityId: string) => ({ type: 'books', id: entityId })

/**
 * The shared Send for approval for a reopen: the company, the months, the lock after, and
 * **Why?** starting with the reason. The organization's only owner has nobody to ask, so for
 * them it reopens at once, after a confirm that says so.
 */
export function SendReopen({ c, from, reason, open, onOpenChange, ...props }: Props) {
  const read = useQuery({
    ...approvalPreviewQuery(PERIOD_REOPEN, reopenSubject(c.entityId)),
    enabled: open,
  })
  const preview = read.data
  const months = c.lockedThrough ? monthsText({ from, through: c.lockedThrough }) : ''
  const one = from.slice(0, 7) === c.lockedThrough?.slice(0, 7)
  if (preview?.needed && preview.proceedsWithoutApprover) {
    return (
      <ConfirmDialog
        open={open}
        onOpenChange={onOpenChange}
        title={`Reopen ${months}?`}
        confirmLabel="Reopen"
        pending={props.pending}
        returnFocus={props.confirmFocus}
        onConfirm={() => props.onSend(undefined)}
        extra={
          props.error ? (
            <p role="alert" className="text-destructive text-sm">
              {apiErrorMessage(props.error)}
            </p>
          ) : undefined
        }
      >
        {`You're the only owner, so ${months} ${one ? 'reopens' : 'reopen'} now for ${c.companyName}. It's noted in the audit log.`}
      </ConfirmDialog>
    )
  }
  const rows: [string, string][] = [
    ['Company', c.companyName],
    ['Reopens', months],
    // The reason isn't repeated here: **Why?** below starts with it.
    ['Lock after', afterReopenText(from, c.ledgerStartOn)],
  ]
  return (
    <SendForApprovalSheet
      open={open}
      onOpenChange={onOpenChange}
      lead={<LockOpenIcon aria-hidden className="size-5 text-muted-foreground" />}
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
      chainState={
        preview
          ? undefined
          : read.isError
            ? { status: 'failed', onRetry: () => void read.refetch() }
            : { status: 'loading' }
      }
      initialReason={reason}
      pending={props.pending}
      error={props.error}
      onSend={props.onSend}
      onCloseAutoFocus={props.onCloseAutoFocus}
    />
  )
}
