import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  APPROVAL_COPY,
  REVERSAL_NOTE_MAX,
  REVERSAL_NOTE_MIN,
  REVERSAL_REASON_LABELS,
  REVERSAL_REASONS,
  type ReceiptDetail,
  type ReversalReason,
} from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection, useOnline } from '@vento/ui/lib/connection'
import { hasFinePointer } from '@vento/ui/lib/pointer'
import { Button } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { Textarea } from '@vento/ui/ui/textarea'
import { LoaderCircleIcon, ShieldIcon, Undo2Icon } from 'lucide-react'
import { useId, useState } from 'react'
import { toast } from 'sonner'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { approvalPreviewQuery } from '@/features/approvals/send/approval-preview'
import { describedBy, LabeledField } from '@/features/sales/form-parts'
import { SheetFrame } from '@/features/team/sheet-frame'
import { client, orpc } from '@/lib/orpc'
import { ComesOff } from './comes-off'
import { reverseConsequence } from './receipt-words'
import { moneyKeys } from './receipts-queries'

type Props = { open: boolean; r: ReceiptDetail; onClose: () => void }

/**
 * Reverse receipt (board ReceiptReverse): reason and **Why?**, then **Send for approval**. Nothing
 * changes until the last approval; whoever recorded it can't approve. The money keeps counting
 * until then.
 */
export function ReverseSheet({ open, r, onClose }: Props) {
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      {open && <Body r={r} onClose={onClose} />}
    </Sheet>
  )
}

function Body({ r, onClose }: Omit<Props, 'open'>) {
  const id = useId()
  const queryClient = useQueryClient()
  const online = useOnline()
  const [reason, setReason] = useState<ReversalReason | ''>('')
  const [note, setNote] = useState('')
  const [problems, setProblems] = useState<{ reason?: string; note?: string }>({})
  const [error, setError] = useState<unknown>(null)
  const [pending, setPending] = useState(false)
  const preview = useQuery(
    approvalPreviewQuery('finance.receipt.reverse', { type: 'receipt', id: r.id }),
  ).data
  const chain = preview?.needed ? preview.chain : null
  const blocked = preview?.needed ? preview.blocked : null

  async function send() {
    if (pending || blocked) return
    const found = {
      reason: reason ? undefined : 'Pick a reason',
      note: note.trim().length >= REVERSAL_NOTE_MIN ? undefined : APPROVAL_COPY.reasonRequired,
    }
    setProblems(found)
    if (found.reason || found.note) {
      document.getElementById(found.reason ? `${id}-reason` : `${id}-note`)?.focus()
      return
    }
    if (!reason) return
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    setError(null)
    setPending(true)
    try {
      const out = await client.finance.receipts.reverse({ id: r.id, reason, note: note.trim() })
      await Promise.all(
        [...moneyKeys(), orpc.approvals.key()].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      )
      toast.success(
        out.status === 'pending' ? `Sent to ${out.waitingOn} for approval` : `${r.number} reversed`,
      )
      onClose()
    } catch (caught) {
      setError(caught)
    } finally {
      setPending(false)
    }
  }

  return (
    <SheetFrame
      title={`Reverse ${r.number}?`}
      description={reverseConsequence(r.amount, r.currency, r.buyerName)}
      lead={<Undo2Icon aria-hidden className="size-5 text-muted-foreground" />}
      onOpenAutoFocus={(event) => {
        // Phones keep the keyboard down; desktops start at the reason.
        event.preventDefault()
        if (hasFinePointer()) document.getElementById(`${id}-reason`)?.focus()
      }}
      footer={
        <>
          <SaveErrorAlert error={blocked ? new Error(blocked) : error} />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose} disabled={pending} className="max-md:h-11">
              Cancel
            </Button>
            <Button
              onClick={() => void send()}
              disabled={pending || Boolean(blocked) || !online}
              aria-busy={pending || undefined}
              title={online ? undefined : "You're offline. Send when you're back online."}
              className="max-md:h-11 max-md:flex-1"
            >
              {pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
              {APPROVAL_COPY.sendTitle}
            </Button>
          </div>
        </>
      }
    >
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          void send()
        }}
        className="flex flex-col gap-4"
      >
        <ComesOff r={r} />
        <LabeledField id={`${id}-reason`} label="Reason" error={problems.reason}>
          <NativeSelect
            id={`${id}-reason`}
            name="reason"
            value={reason}
            onChange={(e) => {
              setReason(e.target.value as ReversalReason)
              setProblems((p) => ({ ...p, reason: undefined }))
            }}
            {...describedBy(`${id}-reason`, problems.reason)}
          >
            <option value="">Choose a reason</option>
            {REVERSAL_REASONS.map((k) => (
              <option key={k} value={k}>
                {REVERSAL_REASON_LABELS[k]}
              </option>
            ))}
          </NativeSelect>
        </LabeledField>
        <LabeledField
          id={`${id}-note`}
          label="Why?"
          hint="The approver reads this. The buyer isn't emailed."
          error={problems.note}
        >
          <Textarea
            id={`${id}-note`}
            name="note"
            rows={3}
            maxLength={REVERSAL_NOTE_MAX}
            value={note}
            placeholder={APPROVAL_COPY.whyPlaceholder}
            onChange={(e) => {
              setNote(e.target.value)
              if (e.target.value.trim().length >= REVERSAL_NOTE_MIN)
                setProblems((p) => ({ ...p, note: undefined }))
            }}
            onKeyDown={(e) => {
              // ⌘↵ sends from the box; a plain Enter is a new line.
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void send()
            }}
            {...describedBy(`${id}-note`, problems.note, true)}
          />
        </LabeledField>
      </form>
      {chain && (
        <p className="flex items-start gap-2 text-[13px]">
          <ShieldIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          {chain} Whoever recorded it can't approve.
        </p>
      )}
    </SheetFrame>
  )
}
