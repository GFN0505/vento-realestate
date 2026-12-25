import { useQuery } from '@tanstack/react-query'
import { dueDateText, moneyText, type OpeningRound } from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { toastApiError } from '@vento/ui/lib/api-errors'
import { ScaleIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { approvalPreviewQuery } from '@/features/approvals/send/approval-preview'
import { SendForApprovalSheet } from '@/features/approvals/send/send-for-approval-sheet'
import { linesText } from '../opening-words'
import { OPENINGS_ACTION } from './opening-notices'
import type { OpeningActions } from './use-opening-actions'
import { workedOutTitle } from './worked-out'

type Props = {
  r: OpeningRound
  companyName: string
  open: boolean
  onOpenChange: (open: boolean) => void
  actions: OpeningActions
}

/**
 * **Send for approval** (plan §5): what will post, who approves it and **Why?**. The organization's
 * only owner has nobody to ask, so for them it posts at once: a confirm with the amount instead,
 * because the books start for good.
 */
export function SendOpenings({ r, companyName, open, onOpenChange, actions }: Props) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const read = useQuery({
    ...approvalPreviewQuery(OPENINGS_ACTION, { type: 'opening_balance', id: r.id }),
    enabled: open,
  })
  const preview = read.data
  const soleOwner = preview?.needed === true && preview.proceedsWithoutApprover
  // What was typed in Why? survives the sheet closing or the preview changing what it shows.
  const reason = useRef<string | null>(null)
  const start = r.startOn ? dueDateText(r.startOn) : ''
  const suggested =
    r.round === 1
      ? `Opening balances at ${start} from the old books`
      : `Adjustment to the opening balances at ${start}`
  // Until the preview answers, Send stays off: for the only owner it posts at once.
  const chainState = preview
    ? undefined
    : read.isError
      ? { status: 'failed' as const, onRetry: () => void read.refetch() }
      : { status: 'loading' as const }
  const amount = moneyText(r.totals.debits, 'NGN')

  async function send(note: string | undefined) {
    if (pending) return
    setPending(true)
    setError(null)
    try {
      const out = await actions.send(note)
      toast.success(out.notice)
      onOpenChange(false)
    } catch (caught) {
      setError(caught)
      if (soleOwner) toastApiError(caught)
    } finally {
      setPending(false)
    }
  }

  if (soleOwner) {
    return (
      <ConfirmDialog
        open={open}
        onOpenChange={onOpenChange}
        title={
          r.round === 1 ? `Post opening balances of ${amount}?` : `Post adjustment of ${amount}?`
        }
        confirmLabel={r.round === 1 ? 'Post opening balances' : 'Post adjustment'}
        pending={pending}
        onConfirm={() => void send(undefined)}
      >
        {r.round === 1
          ? `You're the only owner, so they post now and the books for ${companyName} start. This can't be undone.`
          : `You're the only owner, so the adjustment posts now on the start date. This can't be undone.`}
      </ConfirmDialog>
    )
  }
  return (
    <SendForApprovalSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) setError(null)
        onOpenChange(next)
      }}
      lead={<ScaleIcon aria-hidden className="size-5 text-muted-foreground" />}
      summary={<Summary r={r} companyName={companyName} amount={amount} />}
      chain={preview?.needed ? preview.chain : null}
      blocked={preview?.needed ? preview.blocked : null}
      chainState={chainState}
      initialReason={reason.current ?? suggested}
      onReasonChange={(text) => {
        reason.current = text
      }}
      pending={pending}
      error={error}
      onSend={(why) => void send(why)}
    />
  )
}

function Summary({
  r,
  companyName,
  amount,
}: {
  r: OpeningRound
  companyName: string
  amount: string
}) {
  const rows: [string, string][] = [
    ['Company', companyName],
    ['Start', r.startOn ? `after ${dueDateText(r.startOn)}` : 'Not set'],
    [r.round === 1 ? 'From your old books' : 'Adjustment lines', linesText(r.typed.length)],
    ...r.workedOut.map((w): [string, string] => [workedOutTitle(w), moneyText(w.ngn, 'NGN')]),
    ['Debits and credits', `${amount} each · balanced`],
  ]
  return (
    <dl className="flex flex-col gap-2">
      {rows.map(([k, v]) => (
        <div key={k} className="flex items-baseline justify-between gap-3">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="text-right font-medium tabular-nums">{v}</dd>
        </div>
      ))}
    </dl>
  )
}
