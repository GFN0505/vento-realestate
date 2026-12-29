import { Link } from '@tanstack/react-router'
import { type Bill, formatFileSize } from '@vento/shared'
import { apiErrorMessage } from '@vento/ui/lib/api-errors'
import { useOnline } from '@vento/ui/lib/connection'
import { formatDate } from '@vento/ui/lib/format'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { DownloadIcon, FileTextIcon, LoaderCircleIcon } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { followLink } from '@/lib/pdf-share'

const link =
  'rounded-sm font-medium text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-flex max-md:min-h-11 max-md:items-center'

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-2.5 text-[13px]">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right tabular-nums">{children}</dd>
    </div>
  )
}

/** The invoice from the vendor: always a download (a file from outside, decision 0025). */
function InvoiceFile({ bill }: { bill: Bill }) {
  const online = useOnline()
  const [busy, setBusy] = useState(false)
  const file = bill.invoiceFile
  if (!file) {
    return <span className="text-muted-foreground">Not attached yet</span>
  }
  const download = async () => {
    setBusy(true)
    try {
      followLink((await client.finance.bills.invoiceLink({ id: bill.id })).url)
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <span className="flex flex-col items-end gap-1">
      <span className="flex max-w-full items-center gap-1.5">
        <FileTextIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span id="bill-invoice-name" className="truncate" title={file.name}>
          {file.name}
        </span>
      </span>
      <Button
        variant="outline"
        size="sm"
        onClick={() => void download()}
        disabled={busy || !online}
        aria-busy={busy || undefined}
        // The visible words name it; the file's name is read after them (WCAG 2.5.3).
        aria-describedby="bill-invoice-name"
        className="max-md:h-11"
      >
        {busy ? (
          <LoaderCircleIcon aria-hidden className="animate-spin" />
        ) : (
          <DownloadIcon aria-hidden />
        )}
        Download · {formatFileSize(file.sizeBytes)}
      </Button>
    </span>
  )
}

/**
 * Bill details: the vendor's invoice dates, the day it is booked, when it is due, the company,
 * who recorded it, the invoice file and, once approved, its entry in the books ("JE-0215 ·
 * 3 Dec 2026"; on a void, the mirror's number too).
 */
export function BillFacts({ bill, canSeeBooks }: { bill: Bill; canSeeBooks: boolean }) {
  const open = bill.status === 'approved' || bill.status === 'part_paid'
  const entry = (e: { id: string; number: string }, day: string) =>
    canSeeBooks ? (
      <Link
        to="/finance/accounting/journals/{-$entryId}"
        params={{ entryId: e.id }}
        search={{ entity: bill.entityId }}
        preload="intent"
        className={link}
      >
        {e.number} · {formatDate(day)}
      </Link>
    ) : (
      `${e.number} · ${formatDate(day)}`
    )
  return (
    <section aria-labelledby="bill-facts" className="flex flex-col rounded-[10px] border bg-card">
      <h2
        id="bill-facts"
        className="border-b px-4 py-3 font-heading font-semibold text-[15px] sm:px-5"
      >
        Details
      </h2>
      <dl className="flex flex-col divide-y px-4 sm:px-5">
        <Row label="Invoice date">{formatDate(bill.invoiceDate)}</Row>
        <Row label="Booked on">{formatDate(bill.billDate)}</Row>
        <Row label="Due">
          <span className={cn(open && bill.overdue && 'font-semibold text-status-rose-fg')}>
            {/* Under the Due label, the date; overdue keeps its words ("12 days overdue"). */}
            {open && bill.overdue
              ? `${formatDate(bill.dueDate)} · ${bill.dueWords}`
              : formatDate(bill.dueDate)}
          </span>
        </Row>
        <Row label="Company">{bill.companyName}</Row>
        <Row label="Recorded by">{bill.createdBy}</Row>
        <Row label="Invoice">
          <InvoiceFile bill={bill} />
        </Row>
        {bill.entry && <Row label="In the books">{entry(bill.entry, bill.billDate)}</Row>}
        {bill.voidEntry && bill.voided && (
          <Row label="Void entry">{entry(bill.voidEntry, bill.voided.at)}</Row>
        )}
        {bill.note && <Row label="Note">{bill.note}</Row>}
      </dl>
    </section>
  )
}
