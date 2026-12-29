import { Link } from '@tanstack/react-router'
import type { PoDetail } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { useOnline } from '@vento/ui/lib/connection'
import { Button } from '@vento/ui/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@vento/ui/ui/dropdown-menu'
import {
  BanIcon,
  DownloadIcon,
  EllipsisIcon,
  LoaderCircleIcon,
  LockIcon,
  PackageCheckIcon,
  PencilIcon,
  ReceiptTextIcon,
  SendIcon,
  Share2Icon,
} from 'lucide-react'
import { menuTrigger } from '@/features/land/detail/menu-trigger'
import { PROCUREMENT_COPY, poHeaderStatus, poLinesSummary } from './procurement-words'

export type PoHeaderActions = {
  /** Each is null when the viewer can't take it in this state. */
  edit: (() => void) | null
  send: { label: string; run: () => void; pending: boolean; blocked: boolean } | null
  pdf: { run: () => void; pending: boolean } | null
  share: { run: () => void; pending: boolean } | null
  close: (() => void) | null
  cancel: (() => void) | null
  /** Receive goods: the PO is approved or partly received and the viewer may receive. */
  receive: boolean
  /** Record bill (Finance slice 8): an issued PO, vendor bills on, Finance create. */
  recordBill: (() => void) | null
}

const BAR =
  'max-md:fixed max-md:inset-x-0 max-md:bottom-(--tabbar-height) max-md:z-30 max-md:border-t max-md:bg-background/95 max-md:px-4 max-md:py-2'

const link =
  'rounded-sm font-medium text-foreground underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring'

/**
 * The PO's header (board PODetail): "PO-0007" and where it stands, then vendor, lines and
 * project; the state's actions on the right: a draft's **Edit** and **Send for approval** /
 * **Issue PO**, an issued PO's **Download PDF** (and **Share** on phones), and ⋯ **Close PO**,
 * **Cancel PO**. While goods are expected, **Receive goods** is the primary (board PODetail) and
 * the PDF steps back to outline; it works with no signal (the form is kept on the phone).
 */
export function PoHeader({ po, actions }: { po: PoDetail; actions: PoHeaderActions }) {
  const online = useOnline()
  const status = poHeaderStatus(po)
  const offline = online ? undefined : PROCUREMENT_COPY.offlinePo
  const { edit, send, pdf, share, close, cancel, receive, recordBill } = actions
  const pdfButton = pdf && (
    <Button
      variant={receive ? 'outline' : 'default'}
      onClick={pdf.run}
      disabled={pdf.pending || !online}
      aria-busy={pdf.pending || undefined}
      title={offline}
      className={receive ? 'max-md:h-11' : 'max-md:h-11 max-md:w-full max-md:shadow-lg'}
    >
      {pdf.pending ? (
        <LoaderCircleIcon aria-hidden className="animate-spin" />
      ) : (
        <DownloadIcon aria-hidden />
      )}
      {PROCUREMENT_COPY.downloadPdf}
    </Button>
  )
  return (
    <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
      <div className="flex min-w-0 flex-1 basis-72 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1
            tabIndex={-1}
            className="font-heading font-semibold text-[22px] leading-tight tracking-[-0.02em] outline-hidden sm:text-2xl"
          >
            {po.reference}
          </h1>
          <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
        </div>
        <p className="text-pretty text-[13px] text-muted-foreground tabular-nums">
          <Link
            to="/vendors/{-$vendorId}"
            params={{ vendorId: po.vendor.id }}
            preload="intent"
            className={link}
          >
            {po.vendor.name}
          </Link>
          {' · '}
          {poLinesSummary(po)}
          {' · '}
          <Link
            to="/projects/$projectId"
            params={{ projectId: po.project.id }}
            search={{ tab: 'purchases' }}
            preload="intent"
            className={link}
          >
            {po.project.name}
          </Link>
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {edit && (
          <Button variant="outline" onClick={edit} className="max-md:h-11">
            <PencilIcon aria-hidden />
            Edit
          </Button>
        )}
        {share && (
          <Button
            variant="outline"
            onClick={share.run}
            disabled={share.pending || !online}
            aria-busy={share.pending || undefined}
            title={offline}
            className="h-11 md:hidden"
          >
            {share.pending ? (
              <LoaderCircleIcon aria-hidden className="animate-spin" />
            ) : (
              <Share2Icon aria-hidden />
            )}
            {PROCUREMENT_COPY.share}
          </Button>
        )}
        {receive && pdfButton}
        {(send || pdf || receive) && (
          // The state's one primary; on phones it sticks above the tabs (board PODetailMobile).
          <div className={BAR}>
            {receive && (
              <Button asChild className="max-md:h-11 max-md:w-full max-md:shadow-lg">
                <Link to="/goods/new" search={{ po: po.id }}>
                  <PackageCheckIcon aria-hidden />
                  Receive goods
                </Link>
              </Button>
            )}
            {send && (
              <Button
                onClick={send.run}
                disabled={send.pending || send.blocked || !online}
                aria-busy={send.pending || undefined}
                title={offline}
                className="max-md:h-11 max-md:w-full max-md:shadow-lg"
              >
                {send.pending ? (
                  <LoaderCircleIcon aria-hidden className="animate-spin" />
                ) : (
                  <SendIcon aria-hidden />
                )}
                {send.label}
              </Button>
            )}
            {!receive && pdfButton}
          </div>
        )}
        {(close || cancel || recordBill) && (
          <DropdownMenu>
            <DropdownMenuTrigger aria-label="More actions" className={menuTrigger}>
              <EllipsisIcon aria-hidden className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-44">
              {recordBill && (
                <DropdownMenuItem onSelect={recordBill} className="max-md:min-h-11">
                  <ReceiptTextIcon aria-hidden />
                  {PROCUREMENT_COPY.recordBill}
                </DropdownMenuItem>
              )}
              {close && (
                <DropdownMenuItem onSelect={close} className="max-md:min-h-11">
                  <LockIcon aria-hidden />
                  {PROCUREMENT_COPY.closePo}
                </DropdownMenuItem>
              )}
              {cancel && (
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={cancel}
                  className="max-md:min-h-11"
                >
                  <BanIcon aria-hidden />
                  {PROCUREMENT_COPY.cancelPo}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </header>
  )
}
