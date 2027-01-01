import { useQuery } from '@tanstack/react-query'
import type { StatementTab } from '@vento/shared'
import { EmptyState } from '@vento/ui/components/empty-state'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { TeamPagination } from '@vento/ui/team/pagination'
import { Button } from '@vento/ui/ui/button'
import { CircleCheckIcon, InboxIcon } from 'lucide-react'
import { useEffect } from 'react'
import { ContactsSkeleton, LoadError } from '@/features/contacts/contacts-states'
import { preloadLineMatch } from './line-match-lazy'
import { StatementCards, StatementTable } from './statement-lines'
import { LINES_PAGE_SIZE, statementLinesQuery } from './statement-queries'
import { STATEMENT_COPY, tabEmptyText } from './statement-words'
import type { StatementAddress } from './use-statement-address'

type Props = {
  statementId: string
  tab: StatementTab
  page: number | undefined
  canMatch: boolean
  canItem: boolean
  address: StatementAddress
  /** Every tab's count: an empty Exact tab points at what's still to check. */
  counts: Record<StatementTab, number>
}

/** One tab's lines, 25 a page: skeleton in the list's shape, the tab's empty words, Try again. */
export function StatementTabLines({
  statementId,
  tab,
  page,
  canMatch,
  canItem,
  address,
  counts,
}: Props) {
  const phone = useMediaQuery(PHONE_QUERY)
  const lines = useQuery(statementLinesQuery(statementId, tab, page))
  const data = lines.data
  // A page past the end (lines confirmed meanwhile) goes back to the first.
  const pastEnd = data !== undefined && data.items.length === 0 && data.total > 0
  useEffect(() => {
    if (pastEnd && page) address.page(1)
  }, [pastEnd, page, address])
  const actions = {
    open: (l: { id: string }) => address.open(l.id),
    notBuyer: (l: { id: string }) => address.notBuyer(l.id),
    canMatch,
    canItem,
    onPreload: preloadLineMatch,
  }
  return (
    <div
      aria-busy={lines.isFetching || undefined}
      className={cn(
        'flex min-w-0 flex-col gap-4 transition-opacity duration-150',
        lines.isPlaceholderData && lines.isFetching && 'opacity-60',
      )}
    >
      {lines.isError && !data ? (
        <LoadError
          message={STATEMENT_COPY.linesError}
          onRetry={() => void lines.refetch()}
          retrying={lines.isFetching}
        />
      ) : !data || pastEnd ? (
        <ContactsSkeleton phone={phone} />
      ) : data.items.length === 0 ? (
        <TabEmpty tab={tab} counts={counts} onTab={address.tab} />
      ) : phone ? (
        <StatementCards rows={data.items} tab={tab} {...actions} />
      ) : (
        <StatementTable rows={data.items} tab={tab} {...actions} />
      )}
      {data && (
        <TeamPagination
          page={page ?? 1}
          pageSize={LINES_PAGE_SIZE}
          total={data.total}
          onPage={address.page}
        />
      )}
    </div>
  )
}

/** After Confirm all: "All exact matches confirmed", and the way on to what's left to check. */
function TabEmpty({
  tab,
  counts,
  onTab,
}: {
  tab: StatementTab
  counts: Record<StatementTab, number>
  onTab: (tab: StatementTab) => void
}) {
  const next = tab === 'exact' && counts.check > 0
  return (
    <EmptyState
      icon={tab === 'done' ? InboxIcon : CircleCheckIcon}
      action={
        next ? (
          <Button variant="outline" onClick={() => onTab('check')} className="max-md:h-11">
            Review {counts.check} to check
          </Button>
        ) : undefined
      }
    >
      {tabEmptyText(tab, counts)}
    </EmptyState>
  )
}
