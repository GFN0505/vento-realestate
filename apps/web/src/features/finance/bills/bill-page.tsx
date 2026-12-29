import { ORPCError } from '@orpc/client'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { type Bill, moneyText } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { ArrowLeftIcon } from 'lucide-react'
import { SendForApprovalSheet } from '@/features/approvals/send/send-for-approval-sheet'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { ProcurementSteps } from '@/features/procurement/procurement-steps'
import { usePageTitle } from '@/features/shell/use-page-title'
import { can } from '@/lib/permissions'
import { canOpenAccounting } from '../accounting/accounting-nav'
import { BillAmounts } from './bill-amounts'
import { BillFacts } from './bill-facts'
import { BillHeader, type BillHeaderActions } from './bill-header'
import { BillHistory } from './bill-history'
import { BillLines, BillMatch } from './bill-match'
import { BillCameBack, BillVoidEnded, BillVoided, BillVoidWaiting, BillWaiting } from './bill-notes'
import { BillVendor } from './bill-vendor'
import { billQuery } from './bills-queries'
import type { BillsSearch } from './bills-search'
import { BILLS_COPY } from './bills-words'
import { useBillSend } from './use-bill-send'
import { useBillsAddress } from './use-bills-address'
import { backToHeader, useSendFromAddress, useVoidFromAddress } from './use-send-from-address'
import { LazyVoidBill } from './void-bill-lazy'

const back =
  'inline-flex w-fit max-w-full items-center gap-1 truncate rounded-sm font-semibold text-[13px] text-muted-foreground outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11'

const STEPS = ['Bill received', 'Matched', 'Approved'] as const

/**
 * Where a bill stands (board VendorBill's steps, without Paid, WHT remitted and Credit note until
 * their slices ship): a draft is being recorded, a waiting bill is matched and waits for
 * approval, an approved one has done all three. A void bill shows none.
 */
export function billStep(status: Bill['status']): { current: number; done: number } | null {
  if (status === 'void') return null
  if (status === 'draft') return { current: 0, done: 0 }
  if (status === 'waiting') return { current: 2, done: 2 }
  return { current: 3, done: 3 }
}

/**
 * A bill (board VendorBill, detail archetype): the header with its state's actions, what it
 * waits on or why it came back, the steps, Amounts with the WHT preview and the match with the
 * PO beside the vendor, details and history. Void bill is in the address (`?sheet=void`), so
 * Back closes it.
 */
export function BillPage({ billId, sheet }: { billId: string; sheet?: BillsSearch['sheet'] }) {
  const query = useQuery(billQuery(billId))
  const bill = query.data
  usePageTitle(bill?.number ?? 'Bill', { module: 'finance', recent: bill !== undefined })
  const gone = query.error instanceof ORPCError && query.error.code === 'NOT_FOUND'
  const sticky = bill?.status === 'draft' && bill.can.edit
  return (
    <div className={cn('flex flex-col gap-5', sticky && 'pb-24 md:pb-0')}>
      <Link
        to="/finance/bills/{-$billId}"
        params={{ billId: undefined }}
        search={(prev) => ({ entity: (prev as { entity?: string }).entity })}
        preload="intent"
        className={back}
      >
        <ArrowLeftIcon aria-hidden className="size-4" />
        {BILLS_COPY.title}
      </Link>
      {query.isError && !bill ? (
        <div
          role="alert"
          className="flex flex-col items-start gap-3 rounded-[10px] border bg-card p-5 text-sm text-muted-foreground"
        >
          {gone ? BILLS_COPY.billGone : BILLS_COPY.billError}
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
      ) : !bill ? (
        <BillSkeleton />
      ) : (
        <LoadedBill bill={bill} sheet={sheet} />
      )}
    </div>
  )
}

function LoadedBill({ bill, sheet }: { bill: Bill; sheet?: BillsSearch['sheet'] }) {
  const access = useEffectiveAccess()
  const address = useBillsAddress()
  const sender = useBillSend(() => address.closeSheet())
  const draft = bill.status === 'draft'
  useSendFromAddress(sheet === 'send', bill, sender, address.closeSheet)
  useVoidFromAddress(sheet === 'void', bill, address.closeSheet)
  const came = bill.cameBack && bill.cameBack.kind !== 'cancelled'
  const unattached = draft && bill.can.edit && !bill.can.send
  const step = billStep(bill.status)
  const actions: BillHeaderActions = {
    edit: draft && bill.can.edit ? address.edit : null,
    send:
      draft && bill.can.edit
        ? {
            label: came ? BILLS_COPY.sendAgain : BILLS_COPY.send,
            run: () => sender.start(bill),
            pending: sender.opening || sender.pending,
            blocked: unattached ? BILLS_COPY.attachFirst : null,
          }
        : null,
    void: bill.can.void ? address.openVoid : null,
  }
  const hasFreeLines = bill.lines.some((l) => l.kind !== 'po')
  return (
    <>
      <BillHeader bill={bill} actions={actions} />
      <BillWaiting bill={bill} />
      <BillVoidWaiting bill={bill} />
      <BillCameBack bill={bill} />
      <BillVoidEnded bill={bill} />
      <BillVoided bill={bill} />
      {step && <ProcurementSteps steps={STEPS} {...step} />}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <BillAmounts bill={bill} />
          <BillMatch bill={bill} />
          {(hasFreeLines || !bill.match) && <BillLines bill={bill} />}
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <BillVendor bill={bill} canEdit={can(access.permissions, 'finance', 'edit')} />
          <BillFacts bill={bill} canSeeBooks={canOpenAccounting(access)} />
          <BillHistory bill={bill} />
        </div>
      </div>
      <LazyVoidBill
        open={bill.can.void && sheet === 'void'}
        bill={bill}
        onClose={address.closeSheet}
      />
      <SendForApprovalSheet
        open={sender.asking !== null}
        onOpenChange={(next) => {
          if (next) return
          sender.stop()
          if (sheet === 'send') address.closeSheet()
        }}
        onCloseAutoFocus={backToHeader}
        summary={
          <>
            <p className="font-semibold">
              {bill.number} · {bill.vendor.name}
            </p>
            <p className="text-muted-foreground tabular-nums">
              {bill.invoiceNumber} · {moneyText(bill.total, 'NGN')}
            </p>
          </>
        }
        chain={sender.asking?.blocked ? null : (sender.asking?.chain ?? null)}
        blocked={sender.asking?.blocked ?? null}
        pending={sender.pending}
        error={sender.error}
        onSend={sender.send}
      />
    </>
  )
}

function BillSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-7 w-56" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      <Skeleton className="h-6 w-full" />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <Skeleton className="h-64 rounded-[10px]" />
        <Skeleton className="h-64 rounded-[10px]" />
      </div>
    </div>
  )
}
