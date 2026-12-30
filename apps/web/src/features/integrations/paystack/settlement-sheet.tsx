import { useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  APPROVAL_COPY,
  APPROVAL_TEXT_MAX,
  type PaystackCompanyCard,
  settlementChangedNotice,
} from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection, useOnline } from '@vento/ui/lib/connection'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Button } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { Textarea } from '@vento/ui/ui/textarea'
import { LandmarkIcon, LoaderCircleIcon } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { describedBy, LabeledField } from '@/features/sales/form-parts'
import { client, orpc } from '@/lib/orpc'
import { INTEGRATIONS_COPY, SETTLEMENT_COPY } from './integrations-words'
import { invalidatePaystack } from './paystack-queries'
import { useConnectPreview } from './use-connect-preview'

export type SettlementSheetProps = {
  open: boolean
  card: PaystackCompanyCard | null
  onClose: () => void
}

/**
 * Change settlement account (Finance edit; plan §7, no board): where Paystack pays out, through
 * the same Owner approval as connecting. The organization's only owner changes it at once.
 */
export function SettlementSheet({ open, card, onClose }: SettlementSheetProps) {
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      {open && card?.connection && <Body card={card} onClose={onClose} />}
    </Sheet>
  )
}

function Body({ card, onClose }: { card: PaystackCompanyCard; onClose: () => void }) {
  const id = useId()
  const online = useOnline()
  const queryClient = useQueryClient()
  const c = card.connection
  const [account, setAccount] = useState(c?.settlesTo.id ?? '')
  const [reason, setReason] = useState('')
  const [why, setWhy] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [pending, setPending] = useState(false)
  // State lags a fast second tap; the ref doesn't.
  const sending = useRef(false)
  // One request waits per company: a settlement change, or new keys.
  const waiting = c?.settlementRequest ?? card.pending?.request ?? null
  const only = card.settlementOptions.length <= 1
  const preview = useConnectPreview(card.entity.id, true)
  const label = card.settlementOptions.find((o) => o.id === account)?.label ?? ''
  const unchanged = account === c?.settlesTo.id
  const off =
    pending || !online || unchanged || preview.blocked !== null || waiting !== null || only

  async function send() {
    if (off || !c || sending.current) return
    if (preview.chain && !reason.trim()) {
      setWhy(APPROVAL_COPY.reasonRequired)
      return document.getElementById(`${id}-why`)?.focus()
    }
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    setError(null)
    sending.current = true
    setPending(true)
    try {
      const out = await client.paystack.changeSettlement({
        connectionId: c.id,
        settlementAccountId: account,
        version: c.version,
        reason: preview.chain ? reason.trim() : undefined,
      })
      toast.success(
        out.status === 'connected' ? settlementChangedNotice(label) : INTEGRATIONS_COPY.sent,
      )
      void queryClient.invalidateQueries({ queryKey: orpc.approvals.key() })
      invalidatePaystack(queryClient)
      onClose()
    } catch (caught) {
      setError(caught)
      invalidatePaystack(queryClient)
    } finally {
      sending.current = false
      setPending(false)
    }
  }

  return (
    <SheetFrame
      title={INTEGRATIONS_COPY.changeSettlement}
      description={card.entity.name}
      lead={<LandmarkIcon aria-hidden className="size-5 text-muted-foreground" />}
      // Integrations puts focus back on ⋯ (useReturnFocus).
      onCloseAutoFocus={(event) => event.preventDefault()}
      footer={
        <>
          <SaveErrorAlert error={error} />
          {waiting && (
            <div role="alert" className="flex flex-col items-start gap-1 text-[13px]">
              <p className="text-status-amber-fg">{SETTLEMENT_COPY.waiting}</p>
              <Link
                to="/approvals"
                search={{ id: waiting.id }}
                className="font-semibold text-link underline-offset-4 hover:underline max-md:py-3"
              >
                {INTEGRATIONS_COPY.seeRequest}
              </Link>
            </div>
          )}
          {!waiting && unchanged && !only && (
            <p className="text-[13px] text-muted-foreground">{SETTLEMENT_COPY.unchanged}</p>
          )}
          {preview.blocked && (
            <p className="text-pretty text-[13px] text-muted-foreground">{preview.blocked}</p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose} disabled={pending} className="max-md:h-11">
              Cancel
            </Button>
            <Button
              type="submit"
              form={`${id}-form`}
              aria-disabled={off || undefined}
              aria-busy={pending || undefined}
              className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50 max-md:h-11 max-md:flex-1"
            >
              {pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
              {preview.soleOwner ? 'Change account' : INTEGRATIONS_COPY.send}
            </Button>
          </div>
        </>
      }
    >
      <form
        id={`${id}-form`}
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          void send()
        }}
        className="flex flex-col gap-4"
      >
        <LabeledField
          id={`${id}-account`}
          label="Settles to"
          hint={only ? undefined : 'Where Paystack pays out the money buyers pay.'}
        >
          <NativeSelect
            id={`${id}-account`}
            name="settlement-account"
            value={account}
            onChange={(e) => setAccount(e.target.value)}
            {...describedBy(`${id}-account`, null, true)}
          >
            {card.settlementOptions.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </NativeSelect>
        </LabeledField>
        {only && (
          <p className="text-[13px] text-muted-foreground">
            Add another naira account in{' '}
            <Link
              to="/finance/bank-accounts"
              search={{ entity: card.entity.id, account: 'new' }}
              className="font-semibold text-link underline-offset-4 hover:underline"
            >
              Bank accounts
            </Link>{' '}
            to change this.
          </p>
        )}
        {preview.chain && !waiting && !only && (
          <p className="font-medium text-[13px]">{preview.chain}</p>
        )}
        {preview.chain && !waiting && !only && (
          <LabeledField id={`${id}-why`} label="Why?" error={why}>
            <Textarea
              id={`${id}-why`}
              name="reason"
              rows={3}
              maxLength={APPROVAL_TEXT_MAX}
              value={reason}
              placeholder="We moved our Paystack payouts to Wema"
              onChange={(e) => {
                setReason(e.target.value)
                if (why && e.target.value.trim()) setWhy(null)
              }}
              {...describedBy(`${id}-why`, why)}
            />
          </LabeledField>
        )}
      </form>
    </SheetFrame>
  )
}
