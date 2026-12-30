import { Link } from '@tanstack/react-router'
import {
  PAYSTACK_PROCESSOR_NOTE,
  PAYSTACK_PROCESSOR_NOTICE,
  PAYSTACK_UNAVAILABLE_MESSAGE,
  type PaystackCompanyCard,
  type PreparePaystackOutput,
} from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { useOnline } from '@vento/ui/lib/connection'
import { dataString, errorReason } from '@vento/ui/lib/error-data'
import { Button } from '@vento/ui/ui/button'
import { LoaderCircleIcon, PlugIcon, SendIcon } from 'lucide-react'
import { useState } from 'react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { SendForApprovalSheet } from '@/features/approvals/send/send-for-approval-sheet'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { INTEGRATIONS_COPY, modeText } from './integrations-words'
import type { useConnect } from './use-connect'
import type { useConnectPreview } from './use-connect-preview'

type Props = {
  /** The primary button's id: focus lands on it once the test works. */
  id: string
  card: PaystackCompanyCard
  settlesTo: string
  result: PreparePaystackOutput
  connect: ReturnType<typeof useConnect>
  preview: ReturnType<typeof useConnectPreview>
  onCancel: () => void
}

/**
 * The tested connection's footer: **Send for approval**, which asks **Why?** in the shared sheet
 * when someone else approves. The organization's only owner has nobody else to ask, so they
 * confirm the processor notice themselves and it connects at once (plan §2 rule 5). With no rule
 * the server refuses in the engine's words, shown here.
 */
export function ConnectSend({ id, card, settlesTo, result, connect, preview, onCancel }: Props) {
  const online = useOnline()
  const access = useEffectiveAccess()
  const [asking, setAsking] = useState<'why' | 'notice' | null>(null)
  const sending = connect.pending === 'send'
  const waitingId =
    errorReason(connect.error) === 'already_pending' ? dataString(connect.error, 'requestId') : null
  const off = sending || !online || preview.blocked !== null || preview.query.isPending
  const start = () => {
    if (off) return
    if (preview.soleOwner) return setAsking('notice')
    // No rule: the server says so in the engine's words; a chain asks Why? first.
    if (!preview.chain) return void connect.send({})
    setAsking('why')
  }
  return (
    <>
      <SaveErrorAlert error={asking ? null : connect.error} />
      {waitingId && access.approvals === true && (
        <Link
          to="/approvals"
          search={{ id: waitingId }}
          className="w-fit font-semibold text-[13px] text-link underline-offset-4 hover:underline"
        >
          {INTEGRATIONS_COPY.seeRequest}
        </Link>
      )}
      {connect.problems.unavailable && (
        <p role="alert" className="text-[13px] text-status-rose-fg">
          {PAYSTACK_UNAVAILABLE_MESSAGE}
        </p>
      )}
      {preview.blocked && (
        <p className="text-pretty text-[13px] text-muted-foreground">{preview.blocked}</p>
      )}
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          onClick={onCancel}
          disabled={sending}
          className="max-md:h-11"
        >
          Cancel
        </Button>
        <Button
          id={id}
          type="button"
          onClick={start}
          aria-disabled={off || undefined}
          aria-busy={sending || undefined}
          className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50 max-md:h-11 max-md:flex-1"
        >
          {sending ? (
            <LoaderCircleIcon aria-hidden className="animate-spin" />
          ) : preview.soleOwner ? (
            <PlugIcon aria-hidden />
          ) : (
            <SendIcon aria-hidden />
          )}
          {preview.soleOwner ? INTEGRATIONS_COPY.connect : INTEGRATIONS_COPY.send}
        </Button>
      </div>
      <SendForApprovalSheet
        open={asking === 'why'}
        onOpenChange={(o) => !o && setAsking(null)}
        summary={
          <span className="flex flex-col gap-0.5">
            <span className="font-semibold">Connect Paystack · {card.entity.name}</span>
            <span className="text-muted-foreground">{modeText(result.mode, result.keyLast4)}</span>
            <span className="text-muted-foreground">Settles to {settlesTo}</span>
          </span>
        }
        chain={preview.chain}
        pending={sending}
        error={connect.error}
        onSend={(reason) => void connect.send({ reason }).then((ok) => ok && setAsking(null))}
      />
      <ConfirmDialog
        open={asking === 'notice'}
        onOpenChange={(o) => !o && setAsking(null)}
        title={`Connect Paystack for ${card.entity.name}?`}
        confirmLabel={INTEGRATIONS_COPY.connect}
        extra={
          <p className="text-[13.5px] text-muted-foreground leading-relaxed">
            {PAYSTACK_PROCESSOR_NOTE}
          </p>
        }
        pending={sending}
        onConfirm={() => {
          setAsking(null)
          void connect.send({ processorNoticeConfirmed: true })
        }}
      >
        {PAYSTACK_PROCESSOR_NOTICE} Nobody else can approve this, so connecting confirms it and
        buyers start getting their own accounts.
      </ConfirmDialog>
    </>
  )
}
