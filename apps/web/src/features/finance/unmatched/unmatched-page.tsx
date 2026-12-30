import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { UnmatchedRow } from '@vento/shared'
import { EmptyState } from '@vento/ui/components/empty-state'
import { FilterChips } from '@vento/ui/components/filter-chips'
import { PageHeader } from '@vento/ui/components/page-header'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { TeamPagination } from '@vento/ui/team/pagination'
import { Button } from '@vento/ui/ui/button'
import { ArrowLeftIcon, InboxIcon, SearchXIcon } from 'lucide-react'
import { useEffect } from 'react'
import { ContactsSkeleton, LoadError } from '@/features/contacts/contacts-states'
import { CHIP_ROW } from '@/features/projects/costs/chip-row'
import { usePageTitle } from '@/features/shell/use-page-title'
import { UnmatchedPanel, UnmatchedSheet } from './unmatched-item'
import { UnmatchedCards, UnmatchedTable } from './unmatched-list'
import { UNMATCHED_PAGE_SIZE, unmatchedListInput, unmatchedListQuery } from './unmatched-queries'
import { unmatchedRoute } from './unmatched-route'
import { validateUnmatchedSearch } from './unmatched-search'
import { countLine, UNMATCHED_CHIPS, UNMATCHED_COPY } from './unmatched-words'
import { useUnmatchedAddress } from './use-unmatched-address'

/** From here the details sit beside the list (the board's two columns); below, in a sheet. */
const WIDE_QUERY = '(min-width: 1280px)'

const back =
  'inline-flex w-fit items-center gap-1 rounded-sm font-semibold text-[13px] text-muted-foreground outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:-mb-3 max-md:min-h-11'

/**
 * Finance → Receipts → Unmatched money in (boards UnmatchedReceipts and UnmatchedMobile; plan
 * §7): Paystack money Vento Real Estate couldn't place for certain, oldest first, 25 a page, with
 * a chip per reason. Wide screens show the picked payment beside the list (the first one until
 * another is picked); phones and tablets open it in a sheet. Read-only until slice 13 brings
 * matching. Follows the top bar's company.
 */
export function UnmatchedPage() {
  usePageTitle(UNMATCHED_COPY.title, { module: 'finance' })
  const phone = useMediaQuery(PHONE_QUERY)
  const wide = useMediaQuery(WIDE_QUERY)
  const raw = unmatchedRoute.useSearch() as Record<string, unknown> & { entity?: string }
  const { item, ...search } = validateUnmatchedSearch(raw)
  const address = useUnmatchedAddress()
  const list = useQuery(unmatchedListQuery(unmatchedListInput({ ...search, entity: raw.entity })))
  const data = list.data
  const pastEnd = data !== undefined && data.items.length === 0 && data.total > 0
  useEffect(() => {
    if (pastEnd && search.page) address.page(1)
  }, [pastEnd, search.page, address])
  const rows = data?.items ?? []
  const selected = item ?? (wide ? rows[0]?.id : undefined)
  const onOpen = (row: UnmatchedRow) => address.open(row.id, !wide)
  // The column is held while the list loads, so nothing moves when it arrives.
  const loading = data === undefined && !list.isError
  const showPanel = wide && (loading || rows.length > 0)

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
        {UNMATCHED_COPY.back}
      </Link>
      <PageHeader
        title={UNMATCHED_COPY.title}
        description={
          <span className="flex flex-col gap-0.5">
            <span>{UNMATCHED_COPY.what}</span>
            <span className={cn('font-medium text-foreground tabular-nums', !data && 'invisible')}>
              {data && data.total > 0 ? countLine(data.total, data.naira) : '\u00a0'}
            </span>
          </span>
        }
      />
      <FilterChips
        label={UNMATCHED_COPY.reasonsLabel}
        chips={UNMATCHED_CHIPS}
        value={search.reason ?? 'all'}
        onChange={(chip) => address.reason(chip === 'all' ? undefined : chip)}
        className={CHIP_ROW}
      />
      <div
        className={cn(
          'grid items-start gap-4',
          // The board's two columns, the details a little narrower so the amounts never cut.
          showPanel && 'xl:grid-cols-[minmax(0,1.25fr)_minmax(22rem,1fr)]',
        )}
      >
        <div
          aria-busy={list.isFetching || undefined}
          className={cn(
            'flex min-w-0 flex-col gap-4 transition-opacity duration-150',
            list.isPlaceholderData && list.isFetching && 'opacity-60',
          )}
        >
          {list.isError && !data ? (
            <LoadError
              message={UNMATCHED_COPY.loadError}
              onRetry={() => void list.refetch()}
              retrying={list.isFetching}
            />
          ) : !data || pastEnd ? (
            <ContactsSkeleton phone={phone} />
          ) : rows.length === 0 ? (
            search.reason ? (
              <EmptyState
                icon={SearchXIcon}
                action={
                  <Button
                    variant="outline"
                    onClick={() => address.reason(undefined)}
                    className="max-md:h-11"
                  >
                    {UNMATCHED_COPY.showAll}
                  </Button>
                }
              >
                {UNMATCHED_COPY.filteredEmpty}
              </EmptyState>
            ) : (
              <EmptyState icon={InboxIcon}>{UNMATCHED_COPY.empty}</EmptyState>
            )
          ) : phone ? (
            <UnmatchedCards rows={rows} onOpen={onOpen} />
          ) : (
            <UnmatchedTable rows={rows} selected={wide ? selected : undefined} onOpen={onOpen} />
          )}
          {data && (
            <TeamPagination
              page={search.page ?? 1}
              pageSize={UNMATCHED_PAGE_SIZE}
              total={data.total}
              onPage={address.page}
            />
          )}
        </div>
        {showPanel && <UnmatchedPanel id={selected} pending={loading} />}
      </div>
      <UnmatchedSheet id={wide ? undefined : item} onClose={address.close} />
    </div>
  )
}
