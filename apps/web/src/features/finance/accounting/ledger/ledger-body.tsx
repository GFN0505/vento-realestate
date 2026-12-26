import { type UseQueryResult, useQuery } from '@tanstack/react-query'
import { type AccountLedger, accountEmptyText, PICK_AN_ACCOUNT } from '@vento/shared'
import { EmptyState } from '@vento/ui/components/empty-state'
import { isNotFound } from '@vento/ui/lib/error-data'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { BookOpenTextIcon, ListTreeIcon } from 'lucide-react'
import { useMemo } from 'react'
import { LoadError } from '@/features/contacts/contacts-states'
import { organizationQuery } from '@/features/organization/profile/organization-queries'
import { useNarrow } from '../use-narrow'
import { LedgerCards } from './ledger-cards'
import { LedgerPager } from './ledger-pager'
import { ledgerRows } from './ledger-rows'
import { LedgerSummary } from './ledger-summary'
import { LedgerTable } from './ledger-table'
import { accountName, LEDGER_COPY, periodWords } from './ledger-words'
import type { useLedgerAddress } from './use-ledger-address'

type Props = {
  query: UseQueryResult<AccountLedger>
  data: AccountLedger | undefined
  picked: boolean
  page: number
  retained: boolean
  address: ReturnType<typeof useLedgerAddress>
}

/** The figures, then the lines; or what's missing: an account, the lines, or the connection. */
export function LedgerBody({ query, data, picked, page, retained, address }: Props) {
  const phone = useMediaQuery(PHONE_QUERY)
  // Date, description, amount and balance need room: below 40rem the lines are cards.
  const width = useNarrow(640)
  const fy = useQuery(organizationQuery()).data?.financialYearStartMonth ?? 1
  const rows = useMemo(() => (data ? ledgerRows(data, fy) : []), [data, fy])
  if (!picked) {
    return <EmptyState icon={ListTreeIcon}>{PICK_AN_ACCOUNT}</EmptyState>
  }
  if (query.isError && !data) {
    if (isNotFound(query.error)) {
      return <EmptyState icon={ListTreeIcon}>{LEDGER_COPY.notFound}</EmptyState>
    }
    return (
      <LoadError
        message={LEDGER_COPY.loadError}
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    )
  }
  const caption = data ? `Lines on ${accountName(data.account)}` : ''
  const cards = phone || width.narrow
  // Another page on its way: the old page's lines would sit under the new page's place, so its
  // rows wait in the skeleton; the period's figures stay (they're the same on every page).
  const turning = query.isPlaceholderData && data !== undefined && data.page !== page
  return (
    <div
      ref={width.ref}
      aria-busy={query.isFetching || undefined}
      className={cn(
        'flex flex-col gap-4 transition-opacity duration-150',
        query.isPlaceholderData && query.isFetching && 'opacity-60',
      )}
    >
      {!data ? (
        <>
          <SummarySkeleton />
          <LinesSkeleton cards={cards} />
        </>
      ) : (
        <>
          <LedgerSummary data={data} fyStartMonth={fy} retained={retained} />
          {turning || (rows.length === 0 && data.total > 0) ? (
            <LinesSkeleton cards={cards} />
          ) : data.items.length === 0 ? (
            <EmptyState icon={BookOpenTextIcon}>
              <span role="status">
                {accountEmptyText(accountName(data.account), periodWords(data.from, data.to))}
              </span>
            </EmptyState>
          ) : cards ? (
            <LedgerCards rows={rows} caption={caption} retained={retained} />
          ) : (
            <LedgerTable rows={rows} caption={caption} retained={retained} />
          )}
          <LedgerPager page={page} total={data.total} onPage={address.page} />
        </>
      )}
    </div>
  )
}

/** The four figures in their grid, so nothing moves when they arrive. */
function SummarySkeleton() {
  return (
    <div
      aria-hidden
      className="@container grid grid-cols-1 gap-px overflow-hidden rounded-lg border bg-border @md:grid-cols-2 @4xl:grid-cols-4"
    >
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex flex-col gap-1.5 bg-card px-3.5 py-3 sm:px-4">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-5 w-36" />
        </div>
      ))}
    </div>
  )
}

/** Rows in the lines' own shape: date and entry, description, amount, balance. */
function LinesSkeleton({ cards }: { cards: boolean }) {
  return (
    <div aria-hidden className="divide-y overflow-hidden rounded-lg border bg-card">
      {Array.from({ length: 8 }, (_, i) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed placeholder rows
          key={i}
          className={cn('flex gap-4 px-5 py-3', cards ? 'flex-col gap-2 px-3.5' : 'items-start')}
        >
          <div className="flex shrink-0 flex-col gap-1.5">
            <Skeleton className="h-3.5 w-20" />
            <Skeleton className="h-3 w-14" />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <Skeleton className="h-3.5 w-3/5" />
            <Skeleton className="h-3 w-2/5" />
          </div>
          <Skeleton className={cn('h-3.5 w-24', cards ? 'self-end' : 'shrink-0')} />
          {!cards && <Skeleton className="h-3.5 w-32 shrink-0" />}
        </div>
      ))}
    </div>
  )
}
