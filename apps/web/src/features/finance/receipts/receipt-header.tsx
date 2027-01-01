import type { ReceiptDetail } from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { Button } from '@vento/ui/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@vento/ui/ui/dropdown-menu'
import {
  DownloadIcon,
  EllipsisIcon,
  LoaderCircleIcon,
  MailIcon,
  Share2Icon,
  Undo2Icon,
} from 'lucide-react'
import { useState } from 'react'
import { client } from '@/lib/orpc'
import { canShareFiles } from '@/lib/pdf-share'
import { receiptBadge } from '../finance-words'
import { firstName, paystackLine, receiptTitle, receivedLine } from './receipt-words'
import { StatementSource } from './statement-source'
import { useReceiptPdf } from './use-receipt-pdf'

const menuTrigger =
  'inline-flex size-11 items-center justify-center rounded-md border bg-card text-muted-foreground outline-hidden transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring data-[state=open]:bg-muted md:size-8'

const source = {
  link: (id: string) => client.finance.receipts.pdfLink({ id }),
  email: (id: string) => client.finance.receipts.email({ id }),
}

/**
 * A receipt's header (board ReceiptDetail): "RCT-0031 · ₦29,750,000.00" with its status, how it
 * came (and, from Paystack, when it was paid and who matched it), then **Download PDF**, **Share** (phones) and **Email receipt** once issued, and ⋯
 * **Reverse receipt** for Finance edit. A held receipt has no PDF until it's cleared.
 */
export function ReceiptHeader({ r, onReverse }: { r: ReceiptDetail; onReverse: () => void }) {
  const pdf = useReceiptPdf(source)
  const [confirmEmail, setConfirmEmail] = useState(false)
  const to = r.emailTo ?? firstName(r.buyerName)
  const badge = receiptBadge(r.status)
  const issued = r.status !== 'held' && !(r.held && !r.held.clearedAt)
  const title = `Receipt ${r.number} · ${r.unitNumber} · ${r.buyerName}`
  return (
    <header className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
      <div className="flex min-w-0 flex-col gap-1">
        <h1 className="flex flex-wrap items-center gap-x-3 gap-y-1 font-heading font-semibold text-2xl tabular-nums tracking-[-0.02em]">
          {receiptTitle(r)}
          <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
        </h1>
        <p className="text-[13px] text-muted-foreground">
          {r.buyerName} · {r.projectName} {r.unitNumber}
        </p>
        <p className="text-[13px] text-muted-foreground tabular-nums">{receivedLine(r)}</p>
        {paystackLine(r) && (
          <p className="text-[13px] text-muted-foreground tabular-nums">{paystackLine(r)}</p>
        )}
        {r.statementLine && <StatementSource line={r.statementLine} />}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {issued && (
          <Button
            variant="outline"
            disabled={pdf.busy !== null}
            aria-busy={pdf.pending('download', r.id) || undefined}
            onClick={() => void pdf.download(r.id)}
            className="max-md:h-11"
          >
            {pdf.pending('download', r.id) ? (
              <LoaderCircleIcon aria-hidden className="animate-spin" />
            ) : (
              <DownloadIcon aria-hidden />
            )}
            Download PDF
          </Button>
        )}
        {issued && r.status !== 'reversed' && canShareFiles() && (
          <Button
            variant="outline"
            disabled={pdf.busy !== null}
            onClick={() => void pdf.share(r.id, title)}
            className="max-md:h-11"
          >
            {pdf.pending('share', r.id) ? (
              <LoaderCircleIcon aria-hidden className="animate-spin" />
            ) : (
              <Share2Icon aria-hidden />
            )}
            Share
          </Button>
        )}
        {r.can.email && (
          <Button
            variant="outline"
            disabled={pdf.busy !== null}
            onClick={() => setConfirmEmail(true)}
            className="max-md:h-11"
          >
            {pdf.pending('email', r.id) ? (
              <LoaderCircleIcon aria-hidden className="animate-spin" />
            ) : (
              <MailIcon aria-hidden />
            )}
            Email receipt
          </Button>
        )}
        {r.can.reverse && (
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={`More actions for ${r.number}`}
              className={menuTrigger}
            >
              <EllipsisIcon aria-hidden className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto min-w-44">
              <DropdownMenuItem onSelect={onReverse}>
                <Undo2Icon aria-hidden />
                Reverse receipt
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <ConfirmDialog
        open={confirmEmail}
        onOpenChange={setConfirmEmail}
        title={`Email ${r.number} to ${to}?`}
        confirmLabel="Email receipt"
        onConfirm={() => {
          setConfirmEmail(false)
          void pdf.email(r.id, to)
        }}
      >
        {firstName(r.buyerName)} gets the receipt PDF again at the address on their record.
      </ConfirmDialog>
    </header>
  )
}
