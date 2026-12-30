import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { BILL_VOID_REASON_MAX, dueDateText, type RemittanceRow } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { dataString, errorReason } from '@vento/ui/lib/error-data'
import { hasFinePointer } from '@vento/ui/lib/pointer'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Button } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { Textarea } from '@vento/ui/ui/textarea'
import { LoaderCircleIcon, SendIcon, Undo2Icon } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { describedBy, LabeledField } from '@/features/sales/form-parts'
import { orpc } from '@/lib/orpc'
import { BlockedNotice } from '../bills/blocked-notice'
import { cardHeadingOf, focusLater } from './focus-later'
import { REMITTANCE_REVERSE } from './remittance-reversal-note'
import {
  noteRange,
  periodTitle,
  remittanceLine,
  reverseRemittanceConsequence,
  TAXES_COPY,
} from './taxes-words'
import { useReverseRemittance } from './use-reverse-remittance'

export type ReverseRemittanceProps = {
  open: boolean
  remittance: RemittanceRow | null
  entityId: string
  authorityLabel: string
  onClose: () => void
}

/**
 * Sent: the card's heading, then the waiting note once the next read brings it. Kept: back to
 * the remittance's ⋯. Neither there: the title.
 */
function backToMenu(id: string, sent: { current: boolean }) {
  return (event: Event) => {
    const more = document.querySelector<HTMLElement>(`[data-remittance-more="${id}"]`)
    const heading = cardHeadingOf(document.querySelector(`[data-remittance-row="${id}"]`))
    event.preventDefault()
    if (sent.current) {
      focusLater(`waiting:${id}`, heading ?? document.querySelector<HTMLElement>('main h1'))
      return
    }
    ;(more ?? heading ?? document.querySelector<HTMLElement>('main h1'))?.focus()
  }
}

/**
 * Reverse remittance (Finance edit, decision 0086; no board: the reverse-payment sheet): the
 * remittance, what reversing does once someone else approves (the WHT goes back on what is owed,
 * the entry is reversed, its credit notes are cancelled and emailed vendors told), who approves,
 * and the reason, then **Send for approval**. A refusal stays here, reason kept.
 */
export function ReverseRemittanceSheet(props: ReverseRemittanceProps) {
  const { open, remittance, onClose } = props
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      {open && remittance && <Body {...props} remittance={remittance} />}
    </Sheet>
  )
}

function Body({
  remittance: r,
  entityId,
  authorityLabel,
  onClose,
}: ReverseRemittanceProps & { remittance: RemittanceRow }) {
  const id = useId()
  const online = useOnline()
  const access = useEffectiveAccess()
  const [reason, setReason] = useState('')
  const sent = useRef(false)
  const { send, problem, error, pending } = useReverseRemittance(r.id, () => {
    sent.current = true
    onClose()
  })
  const focusReason = () => document.getElementById(`${id}-reason`)?.focus()
  const preview = useQuery(
    orpc.approvals.preview.queryOptions({
      input: {
        actionKey: REMITTANCE_REVERSE,
        subject: { type: 'wht_remittance', id: r.id },
        entityId,
        ngnAmount: r.amount,
      },
      staleTime: 0,
    }),
  )
  const blocked = preview.data?.needed ? preview.data.blocked : null
  const chain = preview.data?.needed && !blocked ? preview.data.chain : null
  const waitingId =
    errorReason(error) === 'reversal_pending' ? dataString(error, 'requestId') : null
  const off = pending || !online || blocked !== null
  const confirm = () => {
    if (off) return
    void send(reason, focusReason)
  }

  return (
    <SheetFrame
      title={`Reverse the ${dueDateText(r.paidOn)} remittance?`}
      description={
        <span className="flex flex-col gap-0.5">
          {reverseRemittanceConsequence(r, authorityLabel).map((line) => (
            <span key={line}>{line}</span>
          ))}
        </span>
      }
      lead={<Undo2Icon aria-hidden className="size-5 text-muted-foreground" />}
      onOpenAutoFocus={(event) => {
        event.preventDefault()
        if (hasFinePointer()) document.getElementById(`${id}-reason`)?.focus()
      }}
      onCloseAutoFocus={backToMenu(r.id, sent)}
      footer={
        <>
          <SaveErrorAlert error={error} />
          {waitingId && access.approvals === true && (
            <Link
              to="/approvals"
              search={{ id: waitingId }}
              className="w-fit font-semibold text-[13px] text-link underline-offset-4 hover:underline"
            >
              See the request
            </Link>
          )}
          {!online && (
            <p id={`${id}-offline`} className="text-[13px] text-muted-foreground">
              {TAXES_COPY.reverseOffline}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose} disabled={pending} className="max-md:h-11">
              Keep
            </Button>
            <Button
              onClick={confirm}
              aria-disabled={off || undefined}
              aria-busy={pending || undefined}
              aria-describedby={blocked ? `${id}-blocked` : online ? undefined : `${id}-offline`}
              title={online ? undefined : TAXES_COPY.reverseOffline}
              className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50 max-md:h-11 max-md:flex-1"
            >
              {pending ? (
                <LoaderCircleIcon aria-hidden className="animate-spin" />
              ) : (
                <SendIcon aria-hidden />
              )}
              {TAXES_COPY.sendReverse}
            </Button>
          </div>
        </>
      }
    >
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          confirm()
        }}
        className="flex flex-col gap-4"
      >
        <div className="flex flex-col gap-1 rounded-[10px] border px-3.5 py-3 text-[13px]">
          <p className="font-semibold">{periodTitle({ authorityLabel })}</p>
          <p className="text-muted-foreground tabular-nums">{remittanceLine(r)}</p>
          <p className="text-muted-foreground tabular-nums">
            {[r.entry?.number, noteRange(r), `by ${r.recordedBy}`].filter(Boolean).join(' · ')}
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
              placeholder="Wrong reference"
              onChange={(e) => setReason(e.target.value)}
              {...describedBy(`${id}-reason`, problem)}
            />
          </LabeledField>
        )}
      </form>
    </SheetFrame>
  )
}
