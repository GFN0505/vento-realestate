import { useQuery } from '@tanstack/react-query'
import type { StatementQueueRow } from '@vento/shared'
import { moneyText } from '@vento/shared'
import { EmptyState } from '@vento/ui/components/empty-state'
import { FilterChips } from '@vento/ui/components/filter-chips'
import { uuidParam } from '@vento/ui/lib/search-params'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { TeamPagination } from '@vento/ui/team/pagination'
import { CircleCheckIcon, InboxIcon } from 'lucide-react'
import { useEffect } from 'react'
import { ContactsSkeleton, LoadError } from '@/features/contacts/contacts-states'
import { LINE_STATUS_CHIPS, UNMATCHED_COPY } from '@/features/finance/unmatched/unmatched-words'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'
import { preloadLineMatch } from './line-match-lazy'
import { LineSheets, type LineSheetsAddress, type LineSheetsSearch } from './line-sheets'
import { recordsBankItems } from './statement-access'
import { StatementCards, StatementTable } from './statement-lines'
import { LINES_QUEUE_SIZE, linesQueueQuery } from './statement-queries'

/** "6 lines · ₦1,240,000.00". */
const countText = (total: number, naira: string) =>
  `${total} ${total === 1 ? 'line' : 'lines'} · ${moneyText(naira, 'NGN')}`

type Props = {
  entity: string | undefined
  matched: boolean
  page: number | undefined
  search: LineSheetsSearch
  address: LineSheetsAddress & {
    open: (line: string) => void
    status: (matched: boolean) => void
    page: (page: number) => void
  }
  /** The source tabs, when both kinds of money are on. */
  tabs?: React.ReactNode
}

/**
 * Unmatched money in → **Bank statements** (plan §7; `pattern`, the Unmatched list): statement
 * credits the exact rules couldn't place, across the company's bank accounts, oldest first. Each
 * opens the line's sheet: Find buyer, Leave for later, or Not buyer money.
 */
export function UnmatchedLines({ entity, matched, page, search, address, tabs }: Props) {
  const phone = useMediaQuery(PHONE_QUERY)
  const access = useEffectiveAccess()
  const canMatch = can(access.permissions, 'finance', 'create')
  const canItem = recordsBankItems(access)
  const list = useQuery(linesQueueQuery(entity, matched, page))
  const data = list.data
  const rows: readonly StatementQueueRow[] = data?.items ?? []
  const pastEnd = data !== undefined && rows.length === 0 && data.total > 0
  useEffect(() => {
    if (pastEnd && page) address.page(1)
  }, [pastEnd, page, address])
  const open = rows.find((l) => l.id === search.line)
  const tab = matched ? 'done' : 'unmatched'
  const actions = {
    open: (l: { id: string }) => address.open(l.id),
    notBuyer: (l: { id: string }) => address.notBuyer(l.id),
    canMatch,
    canItem,
    onPreload: preloadLineMatch,
    accountOf: (l: { id: string }) => rows.find((r) => r.id === l.id)?.account.label ?? '',
  }
  return (
    <>
      <p className="-mt-3 flex flex-col gap-0.5 text-muted-foreground text-sm">
        <span>{matched ? UNMATCHED_COPY.linesMatchedWhat : UNMATCHED_COPY.linesWhat}</span>
        <span className={cn('font-medium text-foreground tabular-nums', !data && 'invisible')}>
          {data && data.total > 0 ? countText(data.total, data.naira) : '\u00a0'}
        </span>
      </p>
      {tabs}
      <FilterChips
        label={UNMATCHED_COPY.statusLabel}
        chips={LINE_STATUS_CHIPS}
        value={matched ? 'resolved' : 'open'}
        onChange={(v) => address.status(v === 'resolved')}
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
            message={UNMATCHED_COPY.loadError}
            onRetry={() => void list.refetch()}
            retrying={list.isFetching}
          />
        ) : !data || pastEnd ? (
          <ContactsSkeleton phone={phone} />
        ) : rows.length === 0 ? (
          <EmptyState icon={matched ? CircleCheckIcon : InboxIcon}>
            {matched ? UNMATCHED_COPY.linesMatchedEmpty : UNMATCHED_COPY.linesEmpty}
          </EmptyState>
        ) : phone ? (
          <StatementCards rows={rows} tab={tab} {...actions} />
        ) : (
          <StatementTable rows={rows} tab={tab} {...actions} />
        )}
        {data && (
          <TeamPagination
            page={page ?? 1}
            pageSize={LINES_QUEUE_SIZE}
            total={data.total}
            onPage={address.page}
          />
        )}
      </div>
      <LineSheets
        line={open}
        ready={data !== undefined}
        account={open?.account.label ?? ''}
        companyId={open?.account.company.id ?? uuidParam(entity) ?? ''}
        canMatch={canMatch}
        canItem={canItem}
        search={search}
        address={address}
      />
    </>
  )
}
