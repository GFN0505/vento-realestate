import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { BILL_VOID_REASON_MAX, BILL_VOID_REASON_MIN, type Bill, moneyText } from '@vento/shared'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection, useOnline } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { hasFinePointer } from '@vento/ui/lib/pointer'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Button } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { Textarea } from '@vento/ui/ui/textarea'
import { BanIcon, LoaderCircleIcon, SendIcon } from 'lucide-react'
import { useId, useState } from 'react'
import { toast } from 'sonner'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { describedBy, LabeledField } from '@/features/sales/form-parts'
import { client, orpc } from '@/lib/orpc'
import { billQuery, invalidateBills } from './bills-queries'
import { BILL_VOID, BILLS_COPY } from './bills-words'

export type VoidBillProps = { open: boolean; bill: Bill; onClose: () => void }

/**
 * What voiding does, by state: nothing posted yet, or (an approved bill, decision 0082) a request
 * that, once approved, reverses its entry on the day of the approval.
 */
export function voidConsequence(bill: Bill): string {
  const po = bill.lines.some((l) => l.kind === 'po')
  if (bill.status === 'approved') {
    const entry = bill.entry?.number ?? 'its entry'
    const owed = `${moneyText(bill.total, 'NGN')} comes off what you owe ${bill.vendor.name}`
    return po
      ? `Nothing changes until someone else approves. Then ${owed}, ${entry} is reversed on that date, and what it billed on the PO can be billed again.`
      : `Nothing changes until someone else approves. Then ${owed}, and ${entry} is reversed on that date.`
  }
  const freed = po ? ' What it billed on the PO is free to bill again.' : ''
  if (bill.status === 'waiting') {
    return `Its approval request is cancelled. Nothing was posted.${freed}`
  }
  return `Nothing was posted.${freed}`
}

/** Approval rules are the owner's (rules-page): nobody else is told to edit them. */
function BlockedNotice({ id, blocked, owner }: { id: string; blocked: string; owner: boolean }) {
  if (!owner) {
    return (
      <p id={id} className="text-pretty text-[13px] text-muted-foreground">
        {blocked}
      </p>
    )
  }
  // The engine's words end "Ask an owner ...": an owner is told what to do instead.
  const lead = blocked.replace(/\s*Ask an owner.*$/, '')
  return (
    <p id={id} className="text-pretty text-[13px] text-muted-foreground">
      {lead}{' '}
      <Link
        to="/settings/approval-rules"
        className="font-semibold text-link underline-offset-4 hover:underline"
      >
        {lead.startsWith('Nobody else') ? BILLS_COPY.addApprover : BILLS_COPY.addRule}
      </Link>
    </p>
  )
}

/**
 * Void bill (Finance edit): the reason (3–300 characters) and what happens, then **Void
 * BILL-0001**; on an approved bill (decision 0082) who approves it and **Send for approval**, the
 * reason going to the approver. The number stays used. Money waits for the server: nothing
 * changes on screen until it answers, and a refusal stays here with the reason kept.
 */
export function VoidBillSheet({ open, bill, onClose }: VoidBillProps) {
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      {open && <Body bill={bill} onClose={onClose} />}
    </Sheet>
  )
}

function Body({ bill, onClose }: Omit<VoidBillProps, 'open'>) {
  const id = useId()
  const queryClient = useQueryClient()
  const online = useOnline()
  const [reason, setReason] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [pending, setPending] = useState(false)
  // Refused on the version it read: Void waits for the page's fresh read before it can go again.
  const [staleAt, setStaleAt] = useState<number | null>(null)
  const stale = errorReason(error) === 'stale'
  const waitingForLatest = stale && staleAt === bill.version
  // An approved bill's void is a request: who approves it, or why nobody can.
  const asks = bill.status === 'approved'
  const preview = useQuery({
    ...orpc.approvals.preview.queryOptions({
      input: {
        actionKey: BILL_VOID,
        subject: { type: 'vendor_bill', id: bill.id },
        entityId: bill.entityId,
        ngnAmount: bill.total,
      },
      staleTime: 0,
    }),
    enabled: asks,
  })
  const blocked = asks && preview.data?.needed ? preview.data.blocked : null
  const chain = asks && preview.data?.needed && !blocked ? preview.data.chain : null
  const access = useEffectiveAccess()
  const offlineWords = asks ? BILLS_COPY.sendVoidOffline : BILLS_COPY.voidOffline

  async function confirm() {
    if (pending) return
    const text = reason.trim()
    if (text.length < BILL_VOID_REASON_MIN) {
      setProblem(`Say why in at least ${BILL_VOID_REASON_MIN} characters, e.g. Duplicate invoice.`)
      document.getElementById(`${id}-reason`)?.focus()
      return
    }
    setProblem(null)
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    setError(null)
    setPending(true)
    try {
      const out = await client.finance.bills.void({
        id: bill.id,
        version: bill.version,
        reason: text,
      })
      queryClient.setQueryData(billQuery(out.bill.id).queryKey, out.bill)
      invalidateBills(queryClient)
      // "BILL-0001 voided", or for an approved bill "Sent to Aisha Bello for approval".
      toast.success(out.notice)
      onClose()
    } catch (caught) {
      setError(caught)
      if (errorReason(caught) === 'stale') setStaleAt(bill.version)
      // Someone changed it: the page reads it again behind the sheet, the reason stays.
      void queryClient.invalidateQueries({ queryKey: billQuery(bill.id).queryKey })
    } finally {
      setPending(false)
    }
  }

  return (
    <SheetFrame
      title={`Void ${bill.number}?`}
      description={voidConsequence(bill)}
      lead={<BanIcon aria-hidden className="size-5 text-muted-foreground" />}
      onOpenAutoFocus={(event) => {
        event.preventDefault()
        if (hasFinePointer()) document.getElementById(`${id}-reason`)?.focus()
      }}
      onCloseAutoFocus={(event) => {
        // Back to ⋯ (it opened from its menu or the address); after voiding ⋯ may be gone.
        const back =
          document.querySelector<HTMLElement>('[data-bill-more]') ??
          document.querySelector<HTMLElement>('main h1')
        if (!back) return
        event.preventDefault()
        back.focus()
      }}
      footer={
        <>
          <SaveErrorAlert error={error} />
          {stale && (
            <p className="text-[13px] text-muted-foreground">
              The bill behind this sheet now shows the latest. Check it, then void it again.
            </p>
          )}
          {!online && (
            // Touch has no hover: the offline reason is shown, not only the button's title.
            <p id={`${id}-offline`} className="text-[13px] text-muted-foreground">
              {offlineWords}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose} disabled={pending} className="max-md:h-11">
              Keep
            </Button>
            <Button
              variant={asks ? 'default' : 'destructive'}
              onClick={() => void confirm()}
              disabled={pending || !online || waitingForLatest || blocked !== null}
              aria-busy={pending || waitingForLatest || undefined}
              aria-describedby={blocked ? `${id}-blocked` : online ? undefined : `${id}-offline`}
              title={online ? undefined : offlineWords}
              className="max-md:h-11 max-md:flex-1"
            >
              {pending ? (
                <LoaderCircleIcon aria-hidden className="animate-spin" />
              ) : (
                asks && <SendIcon aria-hidden />
              )}
              {asks ? BILLS_COPY.sendVoid : `Void ${bill.number}`}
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
            {bill.vendor.name} · {bill.invoiceNumber}
          </p>
          <p className="text-muted-foreground tabular-nums">{moneyText(bill.total, 'NGN')}</p>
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
              placeholder="Duplicate invoice"
              onChange={(e) => setReason(e.target.value)}
              {...describedBy(`${id}-reason`, problem)}
            />
          </LabeledField>
        )}
      </form>
    </SheetFrame>
  )
}
