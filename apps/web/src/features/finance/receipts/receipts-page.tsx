import { useQuery } from '@tanstack/react-query'
import { lagosTodayIso } from '@vento/shared'
import { EmptyState } from '@vento/ui/components/empty-state'
import { FilterChips } from '@vento/ui/components/filter-chips'
import { PageHeader } from '@vento/ui/components/page-header'
import { SearchField } from '@vento/ui/components/search-field'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { TeamPagination } from '@vento/ui/team/pagination'
import { Button } from '@vento/ui/ui/button'
import { ReceiptTextIcon, SearchXIcon } from 'lucide-react'
import { useEffect } from 'react'
import { ContactsSkeleton, LoadError } from '@/features/contacts/contacts-states'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { CHIP_ROW } from '@/features/projects/costs/chip-row'
import { usePageTitle } from '@/features/shell/use-page-title'
import { can } from '@/lib/permissions'
import { isThisMonthRange, monthLine, RECEIPT_CHIPS, RECEIPTS_COPY } from '../finance-words'
import { RecordButton } from '../record/record-button'
import { DayRangeChip } from './day-range-chip'
import { RECEIPTS_PAGE_SIZE, receiptsListInput, receiptsListQuery } from './receipts-queries'
import type { ReceiptsSearch } from './receipts-search'
import { ReceiptsCards, ReceiptsTable } from './receipts-table'
import { TransfersLink, useTransfersWaiting } from './transfers-link'
import { UnmatchedLink, useUnmatchedCount } from './unmatched-link'
import { useReceiptsAddress } from './use-receipts-address'

type Shell = { entity?: string }

/**
 * Finance → Receipts (board Receipts): the month's counted total, chips All · Held for AML
 * review · Reversed, search, and the receipts newest first, 50 a page. **Record receipt** for
 * Finance create (⌘K too), **Unmatched money in · 2** while Paystack money waits there
 * (Finance slice 12) and **Transfers to check · 2** with the payment page (B4); on a phone's
 * action bar they sit above Record receipt.
 */
export function ReceiptsPage({ search }: { search: ReceiptsSearch & Shell }) {
  usePageTitle(RECEIPTS_COPY.title, { module: 'finance' })
  const canRecord = can(useEffectiveAccess().permissions, 'finance', 'create')
  const phone = useMediaQuery(PHONE_QUERY)
  const address = useReceiptsAddress()
  const input = receiptsListInput(search)
  const list = useQuery(receiptsListQuery(input))
  const data = list.data
  const filtered = Boolean(search.q || search.status || search.from || search.to)
  const pastEnd = data !== undefined && data.items.length === 0 && data.total > 0
  useEffect(() => {
    if (pastEnd && search.page) address.filter({})
  }, [pastEnd, search.page, address])
  const record = () => address.openSheet('record-receipt')
  const unmatched = useUnmatchedCount(search.entity)
  const transfers = useTransfersWaiting(search.entity)
  const bar = canRecord && phone
  // On a phone's action bar the doors sit in a row above Record receipt.
  const doors = unmatched > 0 || transfers !== null

  return (
    <div
      className={cn(
        'flex flex-col gap-5',
        canRecord && (doors ? 'pb-40 md:pb-0' : 'pb-24 md:pb-0'),
      )}
    >
      <PageHeader
        title={RECEIPTS_COPY.title}
        description={
          // The month line is this month's total: shown only when the days are this month's.
          data && isThisMonthRange(search, lagosTodayIso()) ? (
            <span className="tabular-nums">
              {monthLine(data.monthTotalNgn, data.monthCount, data.monthHeldNgn)}
            </span>
          ) : data ? undefined : (
            <span className="invisible">Loading</span>
          )
        }
        actions={
          (canRecord || doors) && (
            <div className="flex flex-wrap gap-2">
              {!bar && <UnmatchedLink count={unmatched} className="max-md:h-11" />}
              {!bar && <TransfersLink waiting={transfers} className="max-md:h-11" />}
              {canRecord && <RecordButton onClick={record} className="max-md:hidden" />}
            </div>
          )
        }
      />
      <div className="flex flex-col gap-2">
        <SearchField
          id="receipts-search"
          value={search.q}
          onSearch={(q) => address.filter({ q })}
          label={RECEIPTS_COPY.search}
          placeholder={RECEIPTS_COPY.searchPlaceholder}
          className="shrink-0 sm:w-80"
        />
        <FilterChips
          label="Status"
          chips={RECEIPT_CHIPS}
          value={search.status ?? 'all'}
          onChange={(chip) => address.filter({ status: chip === 'all' ? undefined : chip })}
          className={CHIP_ROW}
        />
        <DayRangeChip
          from={search.from}
          to={search.to}
          onRemove={() => address.filter({ from: undefined, to: undefined })}
        />
      </div>
      <div
        aria-busy={list.isFetching || undefined}
        className={cn(
          'flex flex-col gap-4 transition-opacity duration-150',
          list.isPlaceholderData && list.isFetching && 'opacity-60',
        )}
      >
        {list.isError && !data ? (
          <LoadError
            message={RECEIPTS_COPY.loadError}
            onRetry={() => void list.refetch()}
            retrying={list.isFetching}
          />
        ) : !data || pastEnd ? (
          <ContactsSkeleton phone={phone} />
        ) : data.items.length === 0 ? (
          filtered ? (
            <EmptyState
              icon={SearchXIcon}
              action={
                <Button
                  variant="outline"
                  onClick={() =>
                    address.filter({
                      q: undefined,
                      status: undefined,
                      from: undefined,
                      to: undefined,
                    })
                  }
                  className="max-md:h-11"
                >
                  {RECEIPTS_COPY.clearFilters}
                </Button>
              }
            >
              {RECEIPTS_COPY.filteredEmpty}
            </EmptyState>
          ) : (
            <EmptyState
              icon={ReceiptTextIcon}
              action={canRecord && <RecordButton onClick={record} />}
            >
              {RECEIPTS_COPY.empty}
            </EmptyState>
          )
        ) : phone ? (
          <ReceiptsCards rows={data.items} />
        ) : (
          <ReceiptsTable rows={data.items} />
        )}
        {data && (
          <TeamPagination
            page={search.page ?? 1}
            pageSize={RECEIPTS_PAGE_SIZE}
            total={data.total}
            onPage={address.page}
          />
        )}
      </div>
      {bar && (
        <div className="fixed inset-x-0 bottom-(--tabbar-height) z-30 flex flex-col gap-2 border-t bg-background/95 px-4 py-2 md:hidden">
          {doors && (
            <div className="flex gap-2">
              <UnmatchedLink count={unmatched} short className="h-11 flex-1" />
              <TransfersLink waiting={transfers} short className="h-11 flex-1" />
            </div>
          )}
          <RecordButton onClick={record} className="shadow-lg" />
        </div>
      )}
    </div>
  )
}
