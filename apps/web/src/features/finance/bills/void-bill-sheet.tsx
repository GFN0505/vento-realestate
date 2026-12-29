import { useQueryClient } from '@tanstack/react-query'
import {
  BILL_VOID_REASON_MAX,
  BILL_VOID_REASON_MIN,
  type Bill,
  billVoidedNotice,
  moneyText,
} from '@vento/shared'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection, useOnline } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { hasFinePointer } from '@vento/ui/lib/pointer'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Button } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { Textarea } from '@vento/ui/ui/textarea'
import { BanIcon, LoaderCircleIcon } from 'lucide-react'
import { useId, useState } from 'react'
import { toast } from 'sonner'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { describedBy, LabeledField } from '@/features/sales/form-parts'
import { client } from '@/lib/orpc'
import { billQuery, invalidateBills } from './bills-queries'

export type VoidBillProps = { open: boolean; bill: Bill; onClose: () => void }

/** What voiding does, by state: nothing posted yet, or the mirror entry on today's date. */
export function voidConsequence(bill: Bill): string {
  const freed = bill.lines.some((l) => l.kind === 'po')
    ? ' What it billed on the PO is free to bill again.'
    : ''
  if (bill.status === 'approved') {
    return `${bill.entry?.number ?? 'Its entry'} is reversed in the books today, and ${moneyText(bill.total, 'NGN')} no longer counts as owed to ${bill.vendor.name}.${freed}`
  }
  if (bill.status === 'waiting') {
    return `Its approval request is cancelled. Nothing was posted.${freed}`
  }
  return `Nothing was posted.${freed}`
}

/**
 * Void bill (Finance edit): the reason (3–300 characters) and what happens, then **Void
 * BILL-0001**. The number stays used. Money waits for the server: nothing changes on screen
 * until it answers, and a refusal stays here with the reason kept.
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
      queryClient.setQueryData(billQuery(out.id).queryKey, out)
      invalidateBills(queryClient)
      toast.success(billVoidedNotice(out.number))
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
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose} disabled={pending} className="max-md:h-11">
              Keep
            </Button>
            <Button
              variant="destructive"
              onClick={() => void confirm()}
              disabled={pending || !online || waitingForLatest}
              aria-busy={pending || waitingForLatest || undefined}
              title={online ? undefined : "You're offline. Void it when you're back online."}
              className="max-md:h-11 max-md:flex-1"
            >
              {pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
              Void {bill.number}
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
      </form>
    </SheetFrame>
  )
}
