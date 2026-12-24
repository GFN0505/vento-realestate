import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { ReceiptDetail } from '@vento/shared'
import { EmptyState } from '@vento/ui/components/empty-state'
import { isNotFound } from '@vento/ui/lib/error-data'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { ArrowLeftIcon, ReceiptTextIcon } from 'lucide-react'
import { useState } from 'react'
import { LoadError } from '@/features/contacts/contacts-states'
import { usePageTitle } from '@/features/shell/use-page-title'
import { RECEIPTS_COPY } from '../finance-words'
import { ClearHeldDialog } from '../held/clear-held-dialog'
import { AppliedCard, HeldNote, ReceiptFacts, ReversedNote } from './receipt-cards'
import { ReceiptHeader } from './receipt-header'
import { ReceiptWaiting } from './receipt-waiting'
import { receiptQuery } from './receipts-queries'
import type { ReceiptsSearch } from './receipts-search'
import { ReverseSheet } from './reverse-sheet'
import { useReceiptsAddress } from './use-receipts-address'

/**
 * A receipt (board ReceiptDetail, detail archetype): the header with its PDF actions, any hold,
 * waiting reversal or reversal, then what it is and what it paid. **Reverse receipt** opens from
 * the address (`?sheet=reverse`), so Back closes it.
 */
export function ReceiptPage({ id, sheet }: { id: string; sheet: ReceiptsSearch['sheet'] }) {
  const query = useQuery(receiptQuery(id))
  const r = query.data
  usePageTitle(r ? `${r.number} · ${r.buyerName}` : 'Receipt', {
    module: 'finance',
    recent: r !== undefined,
  })
  return (
    <div className="flex flex-col gap-5 pb-6">
      <Link
        to="/finance/receipts/{-$receiptId}"
        params={{ receiptId: undefined }}
        search={(prev) => ({ entity: (prev as { entity?: string }).entity })}
        preload="intent"
        className="inline-flex w-fit items-center gap-1 rounded-sm font-semibold text-[13px] text-muted-foreground outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11"
      >
        <ArrowLeftIcon aria-hidden className="size-4" />
        {RECEIPTS_COPY.title}
      </Link>
      {query.isError && !r ? (
        isNotFound(query.error) ? (
          <EmptyState icon={ReceiptTextIcon}>
            <h1 className="mb-1 font-heading font-semibold text-[17px] text-foreground">
              Receipt not found
            </h1>
            {RECEIPTS_COPY.notFound}
          </EmptyState>
        ) : (
          <LoadError
            message={RECEIPTS_COPY.receiptLoadError}
            retrying={query.isFetching}
            onRetry={() => void query.refetch()}
          />
        )
      ) : !r ? (
        <ReceiptSkeleton />
      ) : (
        <Loaded r={r} sheet={sheet} />
      )}
    </div>
  )
}

function Loaded({ r, sheet }: { r: ReceiptDetail; sheet: ReceiptsSearch['sheet'] }) {
  const address = useReceiptsAddress()
  const [clearing, setClearing] = useState(false)
  const held = r.status === 'held' && r.held
  return (
    <>
      <ReceiptHeader r={r} onReverse={() => address.openSheet('reverse')} />
      {held && (
        <HeldNote
          r={r}
          action={
            r.can.clear ? (
              <Button variant="outline" onClick={() => setClearing(true)} className="max-md:h-11">
                Clear
              </Button>
            ) : r.refusals.clear ? (
              <p className="basis-full text-muted-foreground text-xs sm:basis-auto sm:max-w-64">
                {r.refusals.clear}
              </p>
            ) : null
          }
        />
      )}
      {/* One banner: a reversed receipt shows its reversal, not also the hold it once had. */}
      {r.status === 'recorded' && <HeldNote r={r} />}
      {r.waiting && <ReceiptWaiting requestId={r.waiting.requestId} />}
      <ReversedNote r={r} />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,26rem)]">
        <ReceiptFacts r={r} />
        {/* On phones what it paid comes first, under the header. */}
        <div className="max-lg:order-first">
          <AppliedCard r={r} />
        </div>
      </div>
      <ReverseSheet
        open={r.can.reverse && sheet === 'reverse'}
        r={r}
        onClose={address.closeSheet}
      />
      <ClearHeldDialog
        receipt={
          clearing && r.held
            ? {
                id: r.id,
                number: r.number,
                amount: r.amount,
                currency: r.currency,
                buyerName: r.buyerName,
                recordedByName: r.recordedByName,
                reason: r.held.reason,
              }
            : null
        }
        onClose={() => setClearing(false)}
      />
    </>
  )
}

function ReceiptSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-4 w-56" />
        <Skeleton className="h-4 w-80" />
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,26rem)]">
        <Skeleton className="h-64 rounded-[10px]" />
        <Skeleton className="h-40 rounded-[10px]" />
      </div>
    </div>
  )
}
