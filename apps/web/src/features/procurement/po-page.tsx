import { ORPCError } from '@orpc/client'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ISSUED_PO_STATUSES, type PoDetail } from '@vento/shared'
import { useMe } from '@vento/ui/account/use-me'
import { apiErrorMessage } from '@vento/ui/lib/api-errors'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { ArrowLeftIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { SendForApprovalSheet } from '@/features/approvals/send/send-for-approval-sheet'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { usePageTitle } from '@/features/shell/use-page-title'
import { client } from '@/lib/orpc'
import { useOverlayHistory } from '@/lib/overlay-history'
import { canShareFiles, followLink, shareLinkedPdf } from '@/lib/pdf-share'
import { can } from '@/lib/permissions'
import { PoDeliveries } from './po-deliveries'
import { PoDialogs } from './po-dialogs'
import { PoHeader, type PoHeaderActions } from './po-header'
import { PoHistory } from './po-history'
import { PoLinesTable } from './po-lines-table'
import { PoSentBack, PoWaiting, PoWarnings } from './po-notes'
import { poRoute } from './po-route'
import type { PoSearch } from './po-search'
import { PoSteps } from './po-steps'
import { billLeft, PoTerms, PoTiles } from './po-tiles'
import { PosListBackLink } from './pos-list-back-link'
import { poQuery } from './procurement-queries'
import { PROCUREMENT_COPY, poLinesSummary } from './procurement-words'
import { ReceiptSheet } from './receipt-sheet'
import { approvalLine, usePoSend } from './use-po-send'

const back =
  'inline-flex w-fit max-w-full items-center gap-1 truncate rounded-sm font-semibold text-[13px] text-muted-foreground outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11'

/**
 * A purchase order (boards PODetail, PODetailMobile; detail archetype): header with where it
 * stands and the state's actions, the steps, Ordered · Received · Billed · Paid, the lines with
 * VAT and total, and the history beside them. Close and Cancel are in the address (`?dialog=`),
 * so Back closes them.
 */
export function PoPage({ poId }: { poId: string }) {
  const query = useQuery(poQuery(poId))
  const po = query.data
  const fromList = poRoute.useSearch().from === 'list'
  usePageTitle(po?.reference ?? 'Purchase order', { module: 'projects', recent: po !== undefined })
  const gone = query.error instanceof ORPCError && query.error.code === 'NOT_FOUND'
  // Room under the page for the phone's sticky primary, only when there is one.
  const sticky =
    po !== undefined &&
    (po.can.download || po.can.receive || (po.status === 'draft' && !po.waiting && po.can.send))
  return (
    <div className={cn('flex flex-col gap-5', sticky && 'pb-24 md:pb-0')}>
      {fromList || !po ? (
        // From the list (or while the PO loads): back to the list as it was left.
        <PosListBackLink className={back} />
      ) : (
        <Link
          to="/projects/$projectId"
          params={{ projectId: po.project.id }}
          search={{ tab: 'purchases' }}
          preload="intent"
          className={back}
        >
          <ArrowLeftIcon aria-hidden className="size-4" />
          Purchases · {po.project.name}
        </Link>
      )}
      {query.isError && !po ? (
        <div
          role="alert"
          className="flex flex-col items-start gap-3 rounded-[10px] border bg-card p-5 text-sm text-muted-foreground"
        >
          {gone ? PROCUREMENT_COPY.poGone : PROCUREMENT_COPY.poError}
          {!gone && (
            <Button
              variant="outline"
              onClick={() => void query.refetch()}
              disabled={query.isFetching}
              className="max-md:h-11"
            >
              Try again
            </Button>
          )}
        </div>
      ) : !po ? (
        <PoSkeleton />
      ) : (
        <LoadedPo po={po} />
      )}
    </div>
  )
}

const billable: readonly string[] = ISSUED_PO_STATUSES

function LoadedPo({ po }: { po: PoDetail }) {
  const access = useEffectiveAccess()
  // Bills are company-level (slice 8 Q13): a member limited to projects records none.
  const me = useMe()
  // And only in a company they can use (the server refuses the rest).
  const inCompany = me.member?.entityIds == null || me.member.entityIds.includes(po.entity.id)
  const billsOpen =
    access.features.has('finance.vendor_bills') &&
    access.projectLimited !== true &&
    inCompany &&
    can(access.permissions, 'finance', 'view')
  const canBill = billsOpen && can(access.permissions, 'finance', 'create')
  const search = poRoute.useSearch()
  const navigate = poRoute.useNavigate()
  const overlay = useOverlayHistory()
  const sender = usePoSend(po)
  const [busy, setBusy] = useState<'pdf' | 'share' | null>(null)
  const draft = po.status === 'draft'
  const free = draft && !po.waiting
  const line = approvalLine(sender.preview)

  const open = (patch: PoSearch) => overlay.opened(navigate({ search: patch }))
  const closeDialog = () => overlay.close(() => void navigate({ search: {}, replace: true }))
  const pdfRun = (kind: 'pdf' | 'share') => async () => {
    setBusy(kind)
    try {
      const link = await client.projects.po.pdfLink({ id: po.id, disposition: 'attachment' })
      if (kind === 'pdf') followLink(link.url)
      else await shareLinkedPdf(link, `${po.reference} · ${po.vendor.name}`)
    } catch (error) {
      toast.error(apiErrorMessage(error))
    } finally {
      setBusy(null)
    }
  }

  const actions: PoHeaderActions = {
    edit: free && po.can.edit ? () => void navigate({ search: { edit: true } }) : null,
    send:
      free && po.can.send
        ? {
            // After a rejection or expiry; a request its sender cancelled just goes again.
            label:
              po.lastDecision && po.lastDecision.outcome !== 'cancelled'
                ? 'Send again'
                : sender.needed
                  ? PROCUREMENT_COPY.sendForApproval
                  : PROCUREMENT_COPY.issuePo,
            run: sender.start,
            pending: sender.pending || sender.checking,
            blocked: line?.blocked === true,
          }
        : null,
    pdf: po.can.download ? { run: pdfRun('pdf'), pending: busy === 'pdf' } : null,
    share:
      po.can.download && canShareFiles()
        ? { run: pdfRun('share'), pending: busy === 'share' }
        : null,
    close: po.can.close ? () => open({ dialog: 'close' }) : null,
    cancel: po.can.cancel ? () => open({ dialog: 'cancel' }) : null,
    receive: po.can.receive && (po.status === 'approved' || po.status === 'partially_received'),
    recordBill:
      po.billed != null && billable.includes(po.status) && canBill && billLeft(po) === 'some'
        ? () =>
            void navigate({
              to: '/finance/bills/{-$billId}',
              params: { billId: 'new' },
              search: { entity: po.entity.id, po: po.id },
            })
        : null,
  }

  return (
    <>
      <PoHeader po={po} actions={actions} />
      <PoWaiting po={po} canCancel={po.can.cancelRequest} />
      <PoSentBack po={po} />
      <PoWarnings po={po} />
      {free && po.can.send && line && (
        <p
          className={
            line.blocked ? 'text-[13px] text-status-rose-fg' : 'text-[13px] text-muted-foreground'
          }
        >
          {line.text}
        </p>
      )}
      <PoSteps po={po} />
      <PoTiles po={po} billsOpen={billsOpen} />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <PoLinesTable po={po} />
          <PoDeliveries po={po} onOpen={(grn) => open({ grn })} />
          <PoTerms po={po} />
        </div>
        <PoHistory po={po} />
      </div>
      <PoDialogs po={po} dialog={search.dialog} onClose={closeDialog} />
      <ReceiptSheet po={po} grnId={search.grn} onClose={closeDialog} />
      <SendForApprovalSheet
        open={sender.asking}
        onOpenChange={(next) => !next && sender.stopAsking()}
        summary={
          <>
            <p className="font-semibold">
              {po.reference} · {po.vendor.name}
            </p>
            <p className="text-muted-foreground">{poLinesSummary(po)}</p>
          </>
        }
        chain={line && !line.blocked ? line.text : null}
        blocked={line?.blocked ? line.text : null}
        pending={sender.pending}
        error={sender.error}
        onSend={sender.send}
      />
    </>
  )
}

function PoSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      <Skeleton className="h-6 w-full" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-[86px] rounded-[10px]" />
        ))}
      </div>
      <Skeleton className="h-64 rounded-[10px]" />
    </div>
  )
}
