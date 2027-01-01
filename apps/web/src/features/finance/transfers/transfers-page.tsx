import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { TransferNoticeStatus } from '@vento/shared'
import { EmptyState } from '@vento/ui/components/empty-state'
import { FilterChips } from '@vento/ui/components/filter-chips'
import { PageHeader } from '@vento/ui/components/page-header'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { TeamPagination } from '@vento/ui/team/pagination'
import { ArrowLeftIcon, CircleCheckIcon, InboxIcon } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { ContactsSkeleton, LoadError } from '@/features/contacts/contacts-states'
import { usePageTitle } from '@/features/shell/use-page-title'
import { preloadRecordReceipt } from '../record/record-receipt-lazy'
import { NoticeRecord } from './notice-record'
import { NoticeSheet } from './notice-sheet'
import { TransfersCards, TransfersTable } from './transfers-list'
import { TRANSFERS_PAGE_SIZE, transfersListInput, transfersListQuery } from './transfers-queries'
import { transfersRoute } from './transfers-route'
import { validateTransfersSearch } from './transfers-search'
import { TRANSFER_STATUS_CHIPS, TRANSFERS_COPY, viewWords } from './transfers-words'
import { type TransfersAddress, useTransfersAddress } from './use-transfers-address'

const back =
  'inline-flex w-fit items-center gap-1 rounded-sm font-semibold text-[13px] text-muted-foreground outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:-mb-3 max-md:min-h-11'

/** When the top bar's company changes, the old company's notice and page leave the address. */
function useLeaveOnCompany(entity: string | undefined, stale: boolean, address: TransfersAddress) {
  const was = useRef(entity)
  useEffect(() => {
    if (was.current === entity) return
    was.current = entity
    if (stale) address.leaveScope()
  }, [entity, stale, address])
}

/**
 * Finance → Transfers to check (three ways to get paid B4, plan §4; list archetype, no board):
 * buyers' "I've sent it" from the payment page, waiting oldest first, 25 a page, with *Waiting*
 * · *Received* · *Not in the bank*. A notice opens in a sheet (`?item=`), with **Record receipt**
 * (`&sheet=record-receipt`, the receipt sheet filled from it) and **Not in the bank**
 * (`&sheet=not-in-bank`). Follows the top bar's company.
 */
export function TransfersPage() {
  usePageTitle(TRANSFERS_COPY.title, { module: 'finance' })
  const phone = useMediaQuery(PHONE_QUERY)
  const raw = transfersRoute.useSearch() as Record<string, unknown> & { entity?: string }
  const search = validateTransfersSearch(raw)
  const address = useTransfersAddress()
  useLeaveOnCompany(raw.entity, Boolean(search.item || search.page), address)
  const list = useQuery(transfersListQuery(transfersListInput({ ...search, entity: raw.entity })))
  const data = list.data
  const pastEnd = data !== undefined && data.items.length === 0 && data.total > 0
  useEffect(() => {
    if (pastEnd && search.page) address.page(1)
  }, [pastEnd, search.page, address])
  const view: TransferNoticeStatus = search.status ?? 'waiting'
  const rows = data?.items ?? []
  return (
    <div className="flex flex-col gap-5">
      <Link
        to="/finance/receipts/{-$receiptId}"
        params={{ receiptId: undefined }}
        search={(prev) => ({ entity: prev.entity })}
        preload="intent"
        className={back}
      >
        <ArrowLeftIcon aria-hidden className="size-4" />
        {TRANSFERS_COPY.back}
      </Link>
      <PageHeader title={TRANSFERS_COPY.title} description={viewWords(view).what} />
      <FilterChips
        label={TRANSFERS_COPY.statusLabel}
        chips={TRANSFER_STATUS_CHIPS}
        value={view}
        onChange={(v) => address.status(v === 'waiting' ? undefined : v)}
      />
      <div
        aria-busy={list.isFetching || undefined}
        className={cn(
          'flex min-w-0 flex-col gap-4 transition-opacity duration-150',
          list.isPlaceholderData && list.isFetching && 'opacity-60',
        )}
      >
        {list.isError && !data ? (
          <LoadError
            message={TRANSFERS_COPY.loadError}
            onRetry={() => void list.refetch()}
            retrying={list.isFetching}
          />
        ) : !data || pastEnd ? (
          <ContactsSkeleton phone={phone} />
        ) : rows.length === 0 ? (
          <EmptyState icon={view === 'waiting' ? InboxIcon : CircleCheckIcon}>
            {viewWords(view).empty}
          </EmptyState>
        ) : phone ? (
          <TransfersCards
            rows={rows}
            onOpen={(r) => address.open(r.id)}
            onPreload={preloadRecordReceipt}
          />
        ) : (
          <TransfersTable
            rows={rows}
            onOpen={(r) => address.open(r.id)}
            onPreload={preloadRecordReceipt}
          />
        )}
        {data && (
          <TeamPagination
            page={search.page ?? 1}
            pageSize={TRANSFERS_PAGE_SIZE}
            total={data.total}
            onPage={address.page}
          />
        )}
      </div>
      <NoticeSheet
        id={search.sheet === 'record-receipt' ? undefined : search.item}
        marking={search.sheet === 'not-in-bank'}
        onRecord={() => address.sheet('record-receipt')}
        onNotInBank={() => address.sheet('not-in-bank')}
        onBack={address.back}
        onClose={address.close}
      />
      <NoticeRecord
        id={search.sheet === 'record-receipt' ? search.item : undefined}
        onBack={address.back}
        onDone={address.close}
        onRefused={address.back}
      />
    </div>
  )
}
