import { Link } from '@tanstack/react-router'
import {
  type Bill,
  type BillPayment,
  dueDateText,
  monthLabel,
  whtRemittedMessage,
} from '@vento/shared'
import { formatDayMonth } from '@vento/ui/lib/format'
import { Button } from '@vento/ui/ui/button'
import { CircleCheckIcon, DownloadIcon, LoaderCircleIcon } from 'lucide-react'
import { TimelineItem } from '@/components/timeline-item'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { useDownloadNote } from '../taxes/use-credit-notes'
import { whtPayments } from './bill-steps'

/*
 * A bill's payments and the WHT on them once Taxes (Finance slice 10) is in: remitted (decision
 * 0085: such a payment can't be reversed), or still to remit by the period's due date.
 */

const link =
  'rounded-sm font-semibold text-[13px] text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-flex max-md:min-h-11 max-md:items-center'

/** The tax office a payment's WHT goes to: "NRS", "Ogun State IRS". */
const officeOf = (p: BillPayment) => p.whtLines.find((l) => l.authority)?.authority?.label ?? 'NRS'

/** Why ⋯ Reverse payment can't go: the server's words (0085). */
export function remittedRefusal(p: BillPayment): string | null {
  if (!p.remittance) return null
  return whtRemittedMessage({
    wht: p.wht,
    authorityLabel: p.remittance.authorityLabel,
    remittedOn: p.remittance.paidOn,
    reference: p.remittance.reference,
    creditNote: p.remittance.creditNote?.number ?? null,
  })
}

/** Under a payment: "Remitted 15 Jan · WHT-CN-0001", or "To remit by 21 Jan 2027". */
export function PaymentTaxLine({ payment: p }: { payment: BillPayment }) {
  if (p.reversal?.state === 'reversed') return null
  if (p.remittance) {
    const note = p.remittance.creditNote ? ` · ${p.remittance.creditNote.number}` : ''
    return (
      <p className="flex items-center gap-1.5 text-status-emerald-fg">
        <CircleCheckIcon aria-hidden className="size-3.5 shrink-0" />
        Remitted {formatDayMonth(p.remittance.paidOn)}
        {note}
      </p>
    )
  }
  if (!p.dueOn) return null
  return <p className="text-muted-foreground">To remit by {dueDateText(p.dueOn)}</p>
}

/**
 * After payment's tax steps (board VendorBill): "Remit to NRS · due 21 Jan 2027" · "On the
 * December 2026 WHT schedule" with **Open Taxes**, then each remittance: "Remitted 15 Jan 2027 ·
 * ref …" · "WHT-CN-0001" with **Download**. Remitting is done on Taxes, never from the bill.
 */
export function AfterPaymentTax({ bill }: { bill: Bill }) {
  const access = useEffectiveAccess()
  const pdf = useDownloadNote()
  const taxes = access.features.has('finance.tax') && access.projectLimited !== true
  const items = whtPayments(bill.payments)
  // One step per tax office and month: two part payments in December share the 21 Jan date.
  const toRemit = items
    .filter((p) => !p.remittance && p.dueOn)
    .filter(
      (p, i, all) =>
        all.findIndex(
          (q) => officeOf(q) === officeOf(p) && q.paidOn.slice(0, 7) === p.paidOn.slice(0, 7),
        ) === i,
    )
  const remitted = items.filter((p) => p.remittance)
  return (
    <>
      {toRemit.map((p, i) => {
        const title = `Remit to ${officeOf(p)} · due ${dueDateText(p.dueOn ?? '')}`
        const detail = `On the ${monthLabel(p.paidOn)} WHT schedule`
        return (
          <TimelineItem
            key={p.id}
            mark="now"
            title={title}
            detail={detail}
            spoken={`${title}. ${detail}`}
            last={i === toRemit.length - 1 && remitted.length === 0}
            action={
              taxes && (
                <Link
                  to="/finance/taxes"
                  search={{ entity: bill.entityId, month: p.paidOn.slice(0, 7) }}
                  preload="intent"
                  className={link}
                >
                  Open Taxes
                </Link>
              )
            }
          />
        )
      })}
      {remitted.map((p, i) => {
        const r = p.remittance
        if (!r) return null
        const title = `Remitted ${dueDateText(r.paidOn)} · ref ${r.reference}`
        const detail = r.creditNote?.number ?? `To the ${r.authorityLabel}`
        const noteId = r.creditNote?.id
        return (
          <TimelineItem
            key={p.id}
            mark="done"
            title={title}
            detail={detail}
            spoken={`${title}. ${detail}`}
            last={i === remitted.length - 1}
            action={
              noteId &&
              taxes && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void pdf.download(noteId)}
                  disabled={pdf.busy !== null}
                  aria-busy={pdf.busy === noteId || undefined}
                  aria-label={`Download ${r.creditNote?.number}`}
                  className="w-fit max-md:h-11"
                >
                  {pdf.busy === noteId ? (
                    <LoaderCircleIcon aria-hidden className="animate-spin" />
                  ) : (
                    <DownloadIcon aria-hidden />
                  )}
                  Download
                </Button>
              )
            }
          />
        )
      })}
    </>
  )
}

/** Whether After payment has a tax step to show beside what was kept back. */
export const hasTaxSteps = (bill: Bill): boolean =>
  whtPayments(bill.payments).some((p) => p.remittance || p.dueOn)
