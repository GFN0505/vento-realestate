import { useQuery } from '@tanstack/react-query'
import { BILL_VOID_REASON_MAX, type Bill, type BillPayment, moneyText } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { formatDate } from '@vento/ui/lib/format'
import { hasFinePointer } from '@vento/ui/lib/pointer'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Button } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { Textarea } from '@vento/ui/ui/textarea'
import { LoaderCircleIcon, SendIcon, Undo2Icon } from 'lucide-react'
import { useId, useState } from 'react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { describedBy, LabeledField } from '@/features/sales/form-parts'
import { orpc } from '@/lib/orpc'
import { PAYMENT_REVERSE } from './bills-words'
import { BlockedNotice } from './blocked-notice'
import { PAY_COPY, paymentLine, reverseConsequence } from './pay-words'
import { useReversePayment } from './use-reverse-payment'

export type ReversePaymentProps = {
  open: boolean
  bill: Bill
  payment: BillPayment | null
  onClose: () => void
}

/**
 * Sent: to the payment's waiting note. Kept: back to its ⋯ (it opened from there or the address).
 * Neither there: the title.
 */
function backToMenu(paymentId: string | undefined) {
  return (event: Event) => {
    const back =
      document.querySelector<HTMLElement>(`[data-payment-waiting="${paymentId}"]`) ??
      document.querySelector<HTMLElement>(`[data-payment-more="${paymentId}"]`) ??
      document.querySelector<HTMLElement>('main h1')
    if (!back) return
    event.preventDefault()
    back.focus()
  }
}

/**
 * Reverse payment (Finance edit, decision 0084; no board: the void sheet's pattern): the payment,
 * what reversing does once someone else approves, who approves it, and the reason, then **Send
 * for approval**. Nothing changes until the last approval; a refusal stays here, reason kept.
 */
export function ReversePaymentSheet({ open, bill, payment, onClose }: ReversePaymentProps) {
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      {open && payment && <Body bill={bill} payment={payment} onClose={onClose} />}
    </Sheet>
  )
}

function Body({
  bill,
  payment,
  onClose,
}: {
  bill: Bill
  payment: BillPayment
  onClose: () => void
}) {
  const id = useId()
  const online = useOnline()
  const access = useEffectiveAccess()
  const [reason, setReason] = useState('')
  const { send, problem, error, pending, stale, waitingForLatest } = useReversePayment(
    bill,
    payment,
    onClose,
  )
  const focusReason = () => document.getElementById(`${id}-reason`)?.focus()
  const preview = useQuery(
    orpc.approvals.preview.queryOptions({
      input: {
        actionKey: PAYMENT_REVERSE,
        subject: { type: 'bill_payment', id: payment.id },
        entityId: bill.entityId,
        ngnAmount: payment.settled,
      },
      staleTime: 0,
    }),
  )
  const blocked = preview.data?.needed ? preview.data.blocked : null
  const chain = preview.data?.needed && !blocked ? preview.data.chain : null

  const confirm = () => send(reason, focusReason)

  return (
    <SheetFrame
      title={`Reverse the ${formatDate(payment.paidOn)} payment?`}
      description={reverseConsequence(payment, bill.vendor.name)}
      lead={<Undo2Icon aria-hidden className="size-5 text-muted-foreground" />}
      onOpenAutoFocus={(event) => {
        event.preventDefault()
        if (hasFinePointer()) document.getElementById(`${id}-reason`)?.focus()
      }}
      onCloseAutoFocus={backToMenu(payment.id)}
      footer={
        <>
          <SaveErrorAlert error={error} />
          {stale && (
            <p className="text-[13px] text-muted-foreground">
              The bill behind this sheet now shows the latest. Check it, then ask again.
            </p>
          )}
          {!online && (
            <p id={`${id}-offline`} className="text-[13px] text-muted-foreground">
              {PAY_COPY.reverseOffline}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose} disabled={pending} className="max-md:h-11">
              Keep
            </Button>
            <Button
              onClick={() => void confirm()}
              disabled={pending || !online || waitingForLatest || blocked !== null}
              aria-busy={pending || waitingForLatest || undefined}
              aria-describedby={blocked ? `${id}-blocked` : online ? undefined : `${id}-offline`}
              title={online ? undefined : PAY_COPY.reverseOffline}
              className="max-md:h-11 max-md:flex-1"
            >
              {pending ? (
                <LoaderCircleIcon aria-hidden className="animate-spin" />
              ) : (
                <SendIcon aria-hidden />
              )}
              {PAY_COPY.sendReverse}
            </Button>
          </div>
        </>
      }
    >
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          void confirm()
        }}
        className="flex flex-col gap-4"
      >
        <div className="flex flex-col gap-1 rounded-[10px] border px-3.5 py-3 text-[13px]">
          <p className="font-semibold">
            {bill.number} · {bill.vendor.name}
          </p>
          <p className="text-muted-foreground tabular-nums">
            {paymentLine(payment, formatDate(payment.paidOn))}
          </p>
          <p className="text-muted-foreground tabular-nums">
            {moneyText(payment.settled, 'NGN')} settled · {moneyText(payment.bank, 'NGN')} from the
            bank
          </p>
        </div>
        {chain && <p className="text-[13px] font-medium">{chain}</p>}
        {blocked ? (
          <BlockedNotice
            id={`${id}-blocked`}
            blocked={blocked}
            owner={access.roleKey === 'owner'}
          />
        ) : (
          <LabeledField id={`${id}-reason`} label="Reason" error={problem}>
            <Textarea
              id={`${id}-reason`}
              name="reason"
              rows={3}
              maxLength={BILL_VOID_REASON_MAX}
              value={reason}
              placeholder="Paid twice"
              onChange={(e) => setReason(e.target.value)}
              {...describedBy(`${id}-reason`, problem)}
            />
          </LabeledField>
        )}
      </form>
    </SheetFrame>
  )
}
