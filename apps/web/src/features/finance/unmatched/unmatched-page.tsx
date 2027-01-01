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
import { ArrowLeftIcon, CircleCheckIcon, InboxIcon, SearchXIcon } from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { ContactsSkeleton, LoadError } from '@/features/contacts/contacts-states'
import { recordsBankItems, seesStatements } from '@/features/finance/statements/statement-access'
import { UnmatchedLines } from '@/features/finance/statements/unmatched-lines'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { usePageTitle } from '@/features/shell/use-page-title'
import { preloadMatch } from './match-lazy'
import { type MatchContext, UnmatchedPanel, UnmatchedSheet } from './unmatched-item'
import { UnmatchedCards, UnmatchedTable } from './unmatched-list'
import { UnmatchedNotBuyer } from './unmatched-not-buyer'
import { UNMATCHED_PAGE_SIZE, unmatchedListInput, unmatchedListQuery } from './unmatched-queries'
import { ReasonFilter } from './unmatched-reason-filter'
import { unmatchedRoute } from './unmatched-route'
import { type UnmatchedSearch, validateUnmatchedSearch } from './unmatched-search'
import { UnmatchedSources } from './unmatched-sources'
import {
  countLine,
  nextOf,
  UNMATCHED_COPY,
  UNMATCHED_STATUS_CHIPS,
  type UnmatchedStatusChip,
  viewWords,
} from './unmatched-words'
import { useCompanyScope } from './use-company-scope'
import { useUnmatchedAddress } from './use-unmatched-address'

/** From here the details sit beside the list (the board's two columns); below, in a sheet. */
const WIDE_QUERY = '(min-width: 1280px)'

const back =
  'inline-flex w-fit items-center gap-1 rounded-sm font-semibold text-[13px] text-muted-foreground outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:-mb-3 max-md:min-h-11'

/**
 * Finance → Receipts → Unmatched money in (boards UnmatchedReceipts and UnmatchedMobile; plan
 * §7): Paystack money Vento Real Estate couldn't place for certain, oldest first, 25 a page, with
 * a Reason filter and the *Open* · *Matched* · *Closed* chips (slice 13). Wide screens show the
 * picked payment beside the list (the first one until another is picked); phones and tablets open
 * it in a sheet. Finance create matches each one to a sale there. Follows the top bar's company.
 */
export function UnmatchedPage() {
  usePageTitle(UNMATCHED_COPY.title, { module: 'finance' })
  const access = useEffectiveAccess()
  const raw = unmatchedRoute.useSearch() as Record<string, unknown> & { entity?: string }
  const address = useUnmatchedAddress()
  const search = useCompanyScope(validateUnmatchedSearch(raw), raw.entity, address)
  // Finance slice 14: bank statement lines wait here too, with `finance.bank_import`.
  const paystack = access.features.has('finance.paystack')
  const lines = seesStatements(access)
  const source = lines && (search.source === 'statement' || !paystack) ? 'statement' : 'paystack'
  const tabs =
    paystack && lines ? <UnmatchedSources source={source} onSource={address.source} /> : null
  if (source === 'paystack')
    return <PaystackQueue search={search} entity={raw.entity} tabs={tabs} />
  return (
    <div className="flex flex-col gap-5">
      <BackToReceipts />
      <PageHeader title={UNMATCHED_COPY.title} />
      <UnmatchedLines
        entity={raw.entity}
        matched={search.status === 'resolved'}
        page={search.page}
        search={search}
        tabs={tabs}
        address={{
          open: address.line,
          status: address.lineStatus,
          page: address.page,
          sale: address.lineSale,
          notBuyer: (line) => address.notBuyer({ line }),
          journal: address.journal,
          close: address.close,
        }}
      />
    </div>
  )
}

function BackToReceipts() {
  return (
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
  )
}

/** Paystack's queue (slices 12–13), with Not buyer money's journal for Accounting (slice 14). */
function PaystackQueue({
  search: { item, sale, ...search },
  entity,
  tabs,
}: {
  search: UnmatchedSearch
  entity: string | undefined
  tabs: ReactNode
}) {
  const phone = useMediaQuery(PHONE_QUERY)
  const wide = useMediaQuery(WIDE_QUERY)
  const address = useUnmatchedAddress()
  const access = useEffectiveAccess()
  // Not buyer money needs the journal path: bank import's flag, and Accounting to draft it.
  const clears = seesStatements(access)
  const canItem = recordsBankItems(access)
  const raw = { entity }
  const list = useQuery(unmatchedListQuery(unmatchedListInput({ ...search, entity: raw.entity })))
  const data = list.data
  const pastEnd = data !== undefined && data.items.length === 0 && data.total > 0
  useEffect(() => {
    if (pastEnd && search.page) address.page(1)
  }, [pastEnd, search.page, address])
  const rows = data?.items ?? []
  const selected = item ?? (wide ? rows[0]?.id : undefined)
  const onOpen = (row: UnmatchedRow) => address.open(row.id, !wide)
  // The sale goes in the address with its payment: beside the list the first one shows before
  // any row is clicked, and a sale without its payment isn't kept.
  const match: MatchContext | undefined =
    search.status || !selected
      ? undefined
      : {
          sale,
          address: {
            sale: (s) => address.sale(s, selected),
            next: address.next,
            notBuyer: clears ? () => address.notBuyer({ item: selected }) : undefined,
          },
          nextId: nextOf(rows, selected),
        }
  const view: UnmatchedStatusChip = search.status ?? 'open'
  // The column is held while the list loads, so nothing moves when it arrives.
  const loading = data === undefined && !list.isError
  const showPanel = wide && (loading || rows.length > 0)

  return (
    <div className="flex flex-col gap-5">
      <BackToReceipts />
      <PageHeader
        title={UNMATCHED_COPY.title}
        description={
          <span className="flex flex-col gap-0.5">
            <span>{viewWords(view).what}</span>
            <span className={cn('font-medium text-foreground tabular-nums', !data && 'invisible')}>
              {data && data.total > 0 ? countLine(data.total, data.naira) : '\u00a0'}
            </span>
          </span>
        }
      />
      {tabs}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <FilterChips
          label={UNMATCHED_COPY.statusLabel}
          chips={
            clears
              ? UNMATCHED_STATUS_CHIPS
              : UNMATCHED_STATUS_CHIPS.filter((c) => c.value !== 'cleared')
          }
          value={view}
          onChange={(v) => address.status(v === 'open' ? undefined : v)}
        />
        <ReasonFilter value={search.reason} onChange={address.reason} />
      </div>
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
              <EmptyState icon={view === 'open' ? InboxIcon : CircleCheckIcon}>
                {viewWords(view).empty}
              </EmptyState>
            )
          ) : phone ? (
            <UnmatchedCards rows={rows} onOpen={onOpen} onPreload={preloadMatch} />
          ) : (
            <UnmatchedTable
              rows={rows}
              selected={wide ? selected : undefined}
              onOpen={onOpen}
              onPreload={preloadMatch}
            />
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
        {showPanel && <UnmatchedPanel id={selected} pending={loading} match={match} />}
      </div>
      <UnmatchedSheet
        id={wide || search.sheet || search.journal ? undefined : item}
        onClose={address.close}
        match={match}
      />
      {clears && (
        <UnmatchedNotBuyer search={{ ...search, item, sale }} canItem={canItem} address={address} />
      )}
    </div>
  )
}
